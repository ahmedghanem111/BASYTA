import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CaptainPaymentStatus,
  FinancialTransactionType,
  OrderType,
  Prisma,
  SettlementItemType,
  SettlementObjectionStatus,
  SettlementStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ACCOUNT_CODES, LedgerService } from '../financial/ledger/ledger.service';
import { CURRENCY_EGP, Money } from '../financial/money/money.util';
import { FinancialProjectionsService } from '../financial/projections/financial-projections.service';
import { getLatestSettlementPeriodBounds } from './cairo-schedule.util';

@Injectable()
export class SettlementsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SettlementsService.name);
  private schedulerTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly ledger: LedgerService,
    private readonly projections: FinancialProjectionsService,
  ) {}

  onModuleInit(): void {
    const env = this.configService.get<string>('NODE_ENV', 'development');
    if (env !== 'test') {
      // Check every 15 minutes if Thursday 23:59 Africa/Cairo period needs generation
      this.schedulerTimer = setInterval(() => {
        void this.generateWeeklySettlements().catch((err) => {
          this.logger.error(`Weekly settlement tick failed: ${err instanceof Error ? err.message : 'Unknown'}`);
        });
      }, 15 * 60 * 1000);
    }
  }

  onModuleDestroy(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  async generateWeeklySettlements(customBounds?: {
    periodKey: string;
    periodStart: Date;
    periodEnd: Date;
    reviewDeadlineAt: Date;
  }) {
    const bounds = customBounds ?? getLatestSettlementPeriodBounds();

    const captains = await this.prisma.captainProfile.findMany({
      select: { userId: true },
    });

    const results: Array<{ captainId: string; settlementId: string; created: boolean }> = [];

    for (const cap of captains) {
      const res = await this.generateForCaptain(cap.userId, bounds);
      if (res) {
        results.push(res);
      }
    }

    return {
      periodKey: bounds.periodKey,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEnd,
      reviewDeadlineAt: bounds.reviewDeadlineAt,
      generatedCount: results.filter((r) => r.created).length,
      totalPeriods: results.length,
      results,
    };
  }

  async generateForCaptain(
    captainId: string,
    bounds: { periodKey: string; periodStart: Date; periodEnd: Date; reviewDeadlineAt: Date },
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtext(${`${captainId}:${bounds.periodKey}`}))
        `;

        const existing = await tx.settlementPeriod.findUnique({
          where: { captainId_periodKey: { captainId, periodKey: bounds.periodKey } },
        });
        if (existing) {
          return { captainId, settlementId: existing.id, created: false };
        }

      const previousPeriod = await tx.settlementPeriod.findFirst({
        where: { captainId, periodEnd: { lt: bounds.periodStart } },
        orderBy: { periodEnd: 'desc' },
      });
      const openingBalance = previousPeriod
        ? Money.fromDecimal(previousPeriod.carryForwardBalance)
        : Money.zero();

      const snapshots = await tx.commissionSnapshot.findMany({
        where: {
          captainId,
          createdAt: { gte: bounds.periodStart, lte: bounds.periodEnd },
        },
        orderBy: { createdAt: 'asc' },
      });

      const cancellationFees = await tx.cancellationFeeRecord.findMany({
        where: {
          captainId,
          createdAt: { gte: bounds.periodStart, lte: bounds.periodEnd },
        },
        orderBy: { createdAt: 'asc' },
      });

      const confirmedPayments = await tx.captainPayment.findMany({
        where: {
          captainId,
          status: CaptainPaymentStatus.CONFIRMED,
          confirmedAt: { gte: bounds.periodStart, lte: bounds.periodEnd },
        },
        orderBy: { confirmedAt: 'asc' },
      });

      let completedRidesCount = 0;
      let completedDeliveriesCount = 0;
      let totalRideFares = Money.zero();
      let totalDeliveryFees = Money.zero();
      let totalCommissions = Money.zero();
      let totalCancellationAllocations = Money.zero();
      let totalConfirmedPayments = Money.zero();

      const itemsToCreate: Array<{
        itemType: SettlementItemType;
        sourceType: string;
        sourceId: string;
        grossAmount: Prisma.Decimal;
        commissionAmount: Prisma.Decimal;
        netAmount: Prisma.Decimal;
        occurredAt: Date;
      }> = [];

      for (const snap of snapshots) {
        const sourceId = snap.rideOrderId ?? snap.deliveryOrderId ?? snap.id;
        const sourceType = snap.orderType === OrderType.RIDE ? 'RIDE_ORDER' : 'DELIVERY_ORDER';
        const alreadyInOther = await tx.settlementItem.findUnique({
          where: { sourceType_sourceId: { sourceType, sourceId } },
        });
        if (alreadyInOther) continue;

        const fare = Money.fromDecimal(snap.baseAmount);
        const comm = Money.fromDecimal(snap.commissionAmount);
        const net = Money.fromDecimal(snap.captainNetAmount);

        if (snap.orderType === OrderType.RIDE) {
          completedRidesCount += 1;
          totalRideFares = totalRideFares.add(fare);
        } else {
          completedDeliveriesCount += 1;
          totalDeliveryFees = totalDeliveryFees.add(fare);
        }
        totalCommissions = totalCommissions.add(comm);

        itemsToCreate.push({
          itemType:
            snap.orderType === OrderType.RIDE
              ? SettlementItemType.RIDE_ORDER
              : SettlementItemType.DELIVERY_ORDER,
          sourceType,
          sourceId,
          grossAmount: fare.toPrismaDecimal(),
          commissionAmount: comm.toPrismaDecimal(),
          netAmount: net.toPrismaDecimal(),
          occurredAt: snap.createdAt,
        });
      }

      for (const fee of cancellationFees) {
        const alreadyInOther = await tx.settlementItem.findUnique({
          where: { sourceType_sourceId: { sourceType: 'CANCELLATION_FEE', sourceId: fee.id } },
        });
        if (alreadyInOther) continue;

        const capAmt = Money.fromDecimal(fee.captainAmount);
        totalCancellationAllocations = totalCancellationAllocations.add(capAmt);

        itemsToCreate.push({
          itemType: SettlementItemType.CANCELLATION_FEE,
          sourceType: 'CANCELLATION_FEE',
          sourceId: fee.id,
          grossAmount: fee.feeAmount,
          commissionAmount: Money.zero().toPrismaDecimal(),
          netAmount: capAmt.toPrismaDecimal(),
          occurredAt: fee.createdAt,
        });
      }

      for (const pay of confirmedPayments) {
        const alreadyInOther = await tx.settlementItem.findUnique({
          where: { sourceType_sourceId: { sourceType: 'CAPTAIN_PAYMENT', sourceId: pay.id } },
        });
        if (alreadyInOther) continue;

        const amt = Money.fromDecimal(pay.amount);
        totalConfirmedPayments = totalConfirmedPayments.add(amt);

        itemsToCreate.push({
          itemType: SettlementItemType.CAPTAIN_PAYMENT,
          sourceType: 'CAPTAIN_PAYMENT',
          sourceId: pay.id,
          grossAmount: amt.toPrismaDecimal(),
          commissionAmount: Money.zero().toPrismaDecimal(),
          netAmount: amt.toPrismaDecimal(),
          occurredAt: pay.confirmedAt ?? pay.submittedAt,
        });
      }

      const wallet = await tx.captainWalletProjection.findUnique({ where: { captainId } });
      const currentOutstandingDebt = wallet ? Money.fromDecimal(wallet.platformDebt) : Money.zero();
      const closingBalance = openingBalance.sub(totalCommissions).add(totalConfirmedPayments);

      const period = await tx.settlementPeriod.create({
        data: {
          periodKey: bounds.periodKey,
          captainId,
          periodStart: bounds.periodStart,
          periodEnd: bounds.periodEnd,
          reviewDeadlineAt: bounds.reviewDeadlineAt,
          openingBalance: openingBalance.toPrismaDecimal(),
          completedRidesCount,
          completedDeliveriesCount,
          totalRideFares: totalRideFares.toPrismaDecimal(),
          totalDeliveryFees: totalDeliveryFees.toPrismaDecimal(),
          totalCommissions: totalCommissions.toPrismaDecimal(),
          totalCancellationAllocations: totalCancellationAllocations.toPrismaDecimal(),
          totalConfirmedPayments: totalConfirmedPayments.toPrismaDecimal(),
          outstandingDebt: currentOutstandingDebt.toPrismaDecimal(),
          closingBalance: closingBalance.toPrismaDecimal(),
          carryForwardBalance: closingBalance.toPrismaDecimal(),
          status: SettlementStatus.GENERATED,
          items: {
            create: itemsToCreate.map((item) => ({
              ...item,
              currency: CURRENCY_EGP,
            })),
          },
        },
      });

      return { captainId, settlementId: period.id, created: true };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.settlementPeriod.findUnique({
          where: { captainId_periodKey: { captainId, periodKey: bounds.periodKey } },
        });
        if (existing) {
          return { captainId, settlementId: existing.id, created: false };
        }
      }
      throw error;
    }
  }

  async listCaptainSettlements(captainId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.settlementPeriod.findMany({
        where: { captainId },
        orderBy: { periodEnd: 'desc' },
        skip,
        take: limit,
        include: {
          _count: { select: { items: true, objections: true } },
        },
      }),
      this.prisma.settlementPeriod.count({ where: { captainId } }),
    ]);
    return { items, total, page, limit };
  }

  async getCaptainSettlementDetail(captainId: string, settlementId: string) {
    const period = await this.prisma.settlementPeriod.findUnique({
      where: { id: settlementId },
      include: {
        items: { orderBy: { occurredAt: 'asc' } },
        objections: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!period) {
      throw new NotFoundException({ code: 'SETTLEMENT_NOT_FOUND', message: 'Settlement period not found' });
    }
    if (period.captainId !== captainId) {
      throw new ForbiddenException({ code: 'NOT_SETTLEMENT_OWNER', message: 'Access denied' });
    }
    return period;
  }

  async submitObjection(
    captainId: string,
    settlementId: string,
    input: { settlementItemId?: string; reason: string; evidenceStorageKey?: string },
  ) {
    if (!input.reason || input.reason.trim().length < 5) {
      throw new BadRequestException({ code: 'OBJECTION_REASON_REQUIRED', message: 'Objection reason is required' });
    }

    return this.prisma.$transaction(async (tx) => {
      const period = await tx.settlementPeriod.findUnique({ where: { id: settlementId } });
      if (!period) {
        throw new NotFoundException({ code: 'SETTLEMENT_NOT_FOUND', message: 'Settlement not found' });
      }
      if (period.captainId !== captainId) {
        throw new ForbiddenException({ code: 'NOT_SETTLEMENT_OWNER', message: 'Access denied' });
      }
      if (period.status === SettlementStatus.CLOSED) {
        throw new ConflictException({
          code: 'SETTLEMENT_ALREADY_CLOSED',
          message: 'Cannot submit objection on a closed settlement',
        });
      }

      if (input.settlementItemId) {
        const item = await tx.settlementItem.findUnique({ where: { id: input.settlementItemId } });
        if (!item || item.settlementPeriodId !== settlementId) {
          throw new NotFoundException({ code: 'SETTLEMENT_ITEM_NOT_FOUND', message: 'Settlement item not found' });
        }
      }

      const objection = await tx.settlementObjection.create({
        data: {
          settlementPeriodId: settlementId,
          settlementItemId: input.settlementItemId,
          captainId,
          reason: input.reason.trim(),
          evidenceStorageKey: input.evidenceStorageKey,
          status: SettlementObjectionStatus.SUBMITTED,
        },
      });

      if (period.status === SettlementStatus.GENERATED) {
        await tx.settlementPeriod.update({
          where: { id: settlementId },
          data: { status: SettlementStatus.UNDER_REVIEW },
        });
      }

      return objection;
    });
  }

  async listCaptainObjections(captainId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.settlementObjection.findMany({
        where: { captainId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: { settlementPeriod: { select: { periodKey: true, status: true } } },
      }),
      this.prisma.settlementObjection.count({ where: { captainId } }),
    ]);
    return { items, total, page, limit };
  }

  async listAllSettlements(status?: SettlementStatus, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where = status ? { status } : {};
    const [items, total] = await Promise.all([
      this.prisma.settlementPeriod.findMany({
        where,
        orderBy: { periodEnd: 'desc' },
        skip,
        take: limit,
        include: { _count: { select: { items: true, objections: true } } },
      }),
      this.prisma.settlementPeriod.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  async listAllObjections(status?: SettlementObjectionStatus, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where = status ? { status } : {};
    const [items, total] = await Promise.all([
      this.prisma.settlementObjection.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: { settlementPeriod: { select: { periodKey: true, captainId: true, status: true } } },
      }),
      this.prisma.settlementObjection.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  async resolveObjection(
    adminUserId: string,
    objectionId: string,
    input: {
      decision: 'ACCEPTED' | 'REJECTED';
      decisionReason: string;
      adjustmentAmount?: string;
      idempotencyKey: string;
    },
    requestId?: string,
  ) {
    if (!input.decisionReason || input.decisionReason.trim().length < 3) {
      throw new BadRequestException({ code: 'DECISION_REASON_REQUIRED', message: 'Decision reason is required' });
    }

    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id"::text, "status"::text FROM "settlement_objections" WHERE "id" = ${objectionId}::uuid FOR UPDATE
      `;
      if (!locked[0]) {
        throw new NotFoundException({ code: 'OBJECTION_NOT_FOUND', message: 'Objection not found' });
      }
      if (
        locked[0].status === SettlementObjectionStatus.ACCEPTED ||
        locked[0].status === SettlementObjectionStatus.REJECTED
      ) {
        throw new ConflictException({ code: 'OBJECTION_ALREADY_RESOLVED', message: 'Objection already resolved' });
      }

      const obj = await tx.settlementObjection.findUniqueOrThrow({ where: { id: objectionId } });
      let adjustmentTxId: string | null = null;

      if (input.decision === 'ACCEPTED' && input.adjustmentAmount) {
        const adj = Money.fromDecimal(input.adjustmentAmount);
        if (adj.isPositive()) {
          // Credit captain's held payable (or reduce debt) via double-entry adjustment — never edit original entries
          const postRes = await this.ledger.postTransaction(tx, {
            transactionType: FinancialTransactionType.SETTLEMENT_ADJUSTMENT,
            sourceType: 'SETTLEMENT_OBJECTION',
            sourceId: obj.id,
            idempotencyKey: input.idempotencyKey,
            description: `Accepted objection adjustment for ${obj.settlementPeriodId}`,
            reason: input.decisionReason.trim(),
            createdByUserId: adminUserId,
            lines: [
              {
                accountCode: ACCOUNT_CODES.ADJUSTMENTS_CONTROL,
                debit: adj,
                captainId: obj.captainId,
                memo: input.decisionReason.trim(),
              },
              {
                accountCode: ACCOUNT_CODES.CAPTAIN_PAYABLES_HELD,
                credit: adj,
                captainId: obj.captainId,
                memo: 'Settlement objection accepted credit adjustment',
              },
            ],
          });
          adjustmentTxId = postRes.transaction.id;

          await this.projections.updateCaptainWallet(tx, obj.captainId, {
            heldByPlatformDelta: adj,
            economicEntitlementsDelta: adj,
          });
        }
      }

      const updated = await tx.settlementObjection.update({
        where: { id: objectionId },
        data: {
          status:
            input.decision === 'ACCEPTED'
              ? SettlementObjectionStatus.ACCEPTED
              : SettlementObjectionStatus.REJECTED,
          reviewedByUserId: adminUserId,
          decisionReason: input.decisionReason.trim(),
          adjustmentTransactionId: adjustmentTxId,
          reviewedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          actorRole: 'ADMIN',
          action: 'SETTLEMENT_OBJECTION_RESOLVED',
          targetType: 'SettlementObjection',
          targetId: objectionId,
          beforeJson: { status: locked[0].status },
          afterJson: {
            status: updated.status,
            decisionReason: input.decisionReason.trim(),
            adjustmentTransactionId: adjustmentTxId,
          },
          requestId,
        },
      });

      return updated;
    });
  }

  async approveSettlement(
    adminUserId: string,
    settlementId: string,
    approvalNotes?: string,
    requestId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id"::text, "status"::text FROM "settlement_periods" WHERE "id" = ${settlementId}::uuid FOR UPDATE
      `;
      if (!locked[0]) {
        throw new NotFoundException({ code: 'SETTLEMENT_NOT_FOUND', message: 'Settlement period not found' });
      }
      if (locked[0].status === SettlementStatus.APPROVED || locked[0].status === SettlementStatus.CLOSED) {
        const existing = await tx.settlementPeriod.findUniqueOrThrow({ where: { id: settlementId } });
        return { idempotent: true, settlement: existing };
      }

      const openObjections = await tx.settlementObjection.count({
        where: {
          settlementPeriodId: settlementId,
          status: { in: [SettlementObjectionStatus.SUBMITTED, SettlementObjectionStatus.UNDER_REVIEW] },
        },
      });
      if (openObjections > 0) {
        throw new ConflictException({
          code: 'SETTLEMENT_OBJECTION_OPEN',
          message: 'Cannot approve or close settlement while objections remain unresolved',
        });
      }

      const updated = await tx.settlementPeriod.update({
        where: { id: settlementId },
        data: {
          status: SettlementStatus.APPROVED,
          approvedByUserId: adminUserId,
          approvedAt: new Date(),
          approvalNotes: approvalNotes?.trim(),
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          actorRole: 'ADMIN',
          action: 'SETTLEMENT_APPROVED',
          targetType: 'SettlementPeriod',
          targetId: settlementId,
          beforeJson: { status: locked[0].status },
          afterJson: { status: SettlementStatus.APPROVED, approvalNotes: approvalNotes?.trim() },
          requestId,
        },
      });

      return { idempotent: false, settlement: updated };
    });
  }

  async closeSettlement(adminUserId: string, settlementId: string, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id"::text, "status"::text FROM "settlement_periods" WHERE "id" = ${settlementId}::uuid FOR UPDATE
      `;
      if (!locked[0]) {
        throw new NotFoundException({ code: 'SETTLEMENT_NOT_FOUND', message: 'Settlement period not found' });
      }
      if (locked[0].status === SettlementStatus.CLOSED) {
        const existing = await tx.settlementPeriod.findUniqueOrThrow({ where: { id: settlementId } });
        return { idempotent: true, settlement: existing };
      }
      if (locked[0].status !== SettlementStatus.APPROVED) {
        throw new ConflictException({
          code: 'SETTLEMENT_NOT_APPROVED',
          message: 'Settlement must be explicitly approved before closing',
        });
      }

      const openObjections = await tx.settlementObjection.count({
        where: {
          settlementPeriodId: settlementId,
          status: { in: [SettlementObjectionStatus.SUBMITTED, SettlementObjectionStatus.UNDER_REVIEW] },
        },
      });
      if (openObjections > 0) {
        throw new ConflictException({
          code: 'SETTLEMENT_OBJECTION_OPEN',
          message: 'Cannot close settlement while objections remain unresolved',
        });
      }

      const updated = await tx.settlementPeriod.update({
        where: { id: settlementId },
        data: {
          status: SettlementStatus.CLOSED,
          closedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          actorRole: 'ADMIN',
          action: 'SETTLEMENT_CLOSED',
          targetType: 'SettlementPeriod',
          targetId: settlementId,
          beforeJson: { status: locked[0].status },
          afterJson: { status: SettlementStatus.CLOSED },
          requestId,
        },
      });

      return { idempotent: false, settlement: updated };
    });
  }
}
