import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CancellationFeeStatus,
  CaptainPaymentMethod,
  CaptainPaymentStatus,
  DeliveryStatus,
  FinancialTransactionType,
  OrderType,
  Prisma,
  RideStatus,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { ACCOUNT_CODES, LedgerService } from '../ledger/ledger.service';
import { CURRENCY_EGP, Money } from '../money/money.util';
import { FinancialProjectionsService } from '../projections/financial-projections.service';

@Injectable()
export class FinancialPostingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly projections: FinancialProjectionsService,
  ) {}

  private async getRatePercent(tx: Prisma.TransactionClient, key: string, fallback: number): Promise<number> {
    const setting = await tx.platformSetting.findUnique({ where: { key } });
    const val = setting?.valueJson as { ratePercent?: number } | null;
    return typeof val?.ratePercent === 'number' ? val.ratePercent : fallback;
  }

  private async getCancellationSplit(
    tx: Prisma.TransactionClient,
    statusAtCancel: string,
  ): Promise<{ captainPercent: number; platformPercent: number }> {
    const isMoving =
      statusAtCancel === RideStatus.CAPTAIN_ARRIVING ||
      statusAtCancel === DeliveryStatus.CAPTAIN_GOING_TO_PICKUP;
    const key = isMoving ? 'cancellation_fee_split_moving' : 'cancellation_fee_split_default';
    const setting = await tx.platformSetting.findUnique({ where: { key } });
    const val = setting?.valueJson as { captainPercent?: number; platformPercent?: number } | null;
    if (typeof val?.captainPercent === 'number' && typeof val?.platformPercent === 'number') {
      return { captainPercent: val.captainPercent, platformPercent: val.platformPercent };
    }
    return isMoving ? { captainPercent: 70, platformPercent: 30 } : { captainPercent: 50, platformPercent: 50 };
  }

  async postRideCompleted(rideOrderId: string, idempotencyKey?: string) {
    const key = idempotencyKey ?? `RIDE_COMMISSION:${rideOrderId}`;

    return this.prisma.$transaction(async (tx) => {
      const existingSnap = await tx.commissionSnapshot.findUnique({ where: { rideOrderId } });
      if (existingSnap) {
        return { idempotent: true, snapshot: existingSnap };
      }

      const ride = await tx.rideOrder.findUnique({ where: { id: rideOrderId } });
      if (!ride) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Ride order not found' });
      }
      if (ride.status !== RideStatus.COMPLETED || !ride.captainId) {
        throw new UnprocessableEntityException({
          code: 'ORDER_NOT_COMPLETED',
          message: 'Ride order is not in COMPLETED state with assigned captain',
        });
      }

      const ratePercent = await this.getRatePercent(tx, 'ride_commission_rate', 10);
      const fare = Money.fromDecimal(ride.fareAmount);
      const commission = fare.percent(ratePercent);
      const captainNet = fare.sub(commission);

      const postResult = await this.ledger.postTransaction(tx, {
        transactionType: FinancialTransactionType.RIDE_COMMISSION,
        sourceType: 'RIDE_ORDER',
        sourceId: ride.id,
        idempotencyKey: key,
        description: `Ride completion commission (${ratePercent}%) for ${ride.orderNumber}`,
        lines: [
          {
            accountCode: ACCOUNT_CODES.CASH_CLEARING,
            debit: captainNet,
            captainId: ride.captainId,
            customerId: ride.customerId,
            orderType: OrderType.RIDE,
            orderId: ride.id,
            memo: 'Captain net cash share retained directly',
          },
          {
            accountCode: ACCOUNT_CODES.CAPTAIN_ENTITLEMENTS_CONTROL,
            credit: captainNet,
            captainId: ride.captainId,
            customerId: ride.customerId,
            orderType: OrderType.RIDE,
            orderId: ride.id,
            memo: 'Captain net economic entitlement',
          },
          {
            accountCode: ACCOUNT_CODES.CAPTAIN_RECEIVABLES,
            debit: commission,
            captainId: ride.captainId,
            customerId: ride.customerId,
            orderType: OrderType.RIDE,
            orderId: ride.id,
            memo: 'Platform commission owed by captain',
          },
          {
            accountCode: ACCOUNT_CODES.COMMISSION_REVENUE,
            credit: commission,
            captainId: ride.captainId,
            customerId: ride.customerId,
            orderType: OrderType.RIDE,
            orderId: ride.id,
            memo: 'Platform ride commission revenue',
          },
        ],
      });

      if (postResult.idempotent) {
        const snap = await tx.commissionSnapshot.findUniqueOrThrow({ where: { rideOrderId } });
        return { idempotent: true, snapshot: snap };
      }

      const snapshot = await tx.commissionSnapshot.create({
        data: {
          orderType: OrderType.RIDE,
          rideOrderId: ride.id,
          captainId: ride.captainId,
          baseAmount: fare.toPrismaDecimal(),
          commissionRate: new Prisma.Decimal(ratePercent.toFixed(2)),
          commissionAmount: commission.toPrismaDecimal(),
          captainNetAmount: captainNet.toPrismaDecimal(),
          currency: CURRENCY_EGP,
          financialTransactionId: postResult.transaction.id,
        },
      });

      await this.projections.updateCaptainWallet(tx, ride.captainId, {
        economicEntitlementsDelta: captainNet,
        directCashCollectedDelta: fare,
        platformDebtDelta: commission,
      });

      return { idempotent: false, snapshot, transaction: postResult.transaction };
    });
  }

  async postDeliveryCompleted(deliveryOrderId: string, idempotencyKey?: string) {
    const key = idempotencyKey ?? `DELIVERY_COMMISSION:${deliveryOrderId}`;

    return this.prisma.$transaction(async (tx) => {
      const existingSnap = await tx.commissionSnapshot.findUnique({ where: { deliveryOrderId } });
      if (existingSnap) {
        return { idempotent: true, snapshot: existingSnap };
      }

      const delivery = await tx.deliveryOrder.findUnique({ where: { id: deliveryOrderId } });
      if (!delivery) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Delivery order not found' });
      }
      if (delivery.status !== DeliveryStatus.DELIVERED || !delivery.captainId) {
        throw new UnprocessableEntityException({
          code: 'ORDER_NOT_COMPLETED',
          message: 'Delivery order is not in DELIVERED state with assigned captain',
        });
      }

      // Commission is strictly on delivery feeAmount only (never product purchase amounts)
      const ratePercent = await this.getRatePercent(tx, 'delivery_commission_rate', 10);
      const deliveryFee = Money.fromDecimal(delivery.fareAmount);
      const commission = deliveryFee.percent(ratePercent);
      const captainNet = deliveryFee.sub(commission);

      const postResult = await this.ledger.postTransaction(tx, {
        transactionType: FinancialTransactionType.DELIVERY_COMMISSION,
        sourceType: 'DELIVERY_ORDER',
        sourceId: delivery.id,
        idempotencyKey: key,
        description: `Delivery completion commission (${ratePercent}%) on delivery fee for ${delivery.orderNumber}`,
        lines: [
          {
            accountCode: ACCOUNT_CODES.CASH_CLEARING,
            debit: captainNet,
            captainId: delivery.captainId,
            customerId: delivery.customerId,
            orderType: OrderType.DELIVERY,
            orderId: delivery.id,
            memo: 'Captain net cash delivery fee retained directly',
          },
          {
            accountCode: ACCOUNT_CODES.CAPTAIN_ENTITLEMENTS_CONTROL,
            credit: captainNet,
            captainId: delivery.captainId,
            customerId: delivery.customerId,
            orderType: OrderType.DELIVERY,
            orderId: delivery.id,
            memo: 'Captain net economic entitlement (delivery fee only)',
          },
          {
            accountCode: ACCOUNT_CODES.CAPTAIN_RECEIVABLES,
            debit: commission,
            captainId: delivery.captainId,
            customerId: delivery.customerId,
            orderType: OrderType.DELIVERY,
            orderId: delivery.id,
            memo: 'Platform delivery commission owed by captain',
          },
          {
            accountCode: ACCOUNT_CODES.COMMISSION_REVENUE,
            credit: commission,
            captainId: delivery.captainId,
            customerId: delivery.customerId,
            orderType: OrderType.DELIVERY,
            orderId: delivery.id,
            memo: 'Platform delivery commission revenue',
          },
        ],
      });

      if (postResult.idempotent) {
        const snap = await tx.commissionSnapshot.findUniqueOrThrow({ where: { deliveryOrderId } });
        return { idempotent: true, snapshot: snap };
      }

      const snapshot = await tx.commissionSnapshot.create({
        data: {
          orderType: OrderType.DELIVERY,
          deliveryOrderId: delivery.id,
          captainId: delivery.captainId,
          baseAmount: deliveryFee.toPrismaDecimal(),
          commissionRate: new Prisma.Decimal(ratePercent.toFixed(2)),
          commissionAmount: commission.toPrismaDecimal(),
          captainNetAmount: captainNet.toPrismaDecimal(),
          currency: CURRENCY_EGP,
          financialTransactionId: postResult.transaction.id,
        },
      });

      await this.projections.updateCaptainWallet(tx, delivery.captainId, {
        economicEntitlementsDelta: captainNet,
        directCashCollectedDelta: deliveryFee,
        platformDebtDelta: commission,
      });

      return { idempotent: false, snapshot, transaction: postResult.transaction };
    });
  }

  async postCancellationByOrder(orderType: OrderType, orderId: string, idempotencyKey?: string) {
    return this.prisma.$transaction(async (tx) => {
      const cancellation = await tx.cancellation.findFirst({
        where: orderType === OrderType.RIDE ? { rideOrderId: orderId } : { deliveryOrderId: orderId },
      });
      if (!cancellation) {
        return { skipped: true, reason: 'NO_CANCELLATION_RECORD' };
      }

      const fee = Money.fromDecimal(cancellation.feeAmount);
      if (!fee.isPositive() || cancellation.feeIntentStatus !== 'PENDING_FINANCIAL_POSTING') {
        return { skipped: true, reason: 'FREE_CANCELLATION' };
      }

      const existingRecord = await tx.cancellationFeeRecord.findUnique({
        where: { cancellationId: cancellation.id },
      });
      if (existingRecord) {
        return { idempotent: true, record: existingRecord };
      }

      let customerId: string;
      let captainId: string | null = null;
      if (orderType === OrderType.RIDE) {
        const order = await tx.rideOrder.findUniqueOrThrow({ where: { id: orderId } });
        customerId = order.customerId;
        captainId = order.captainId;
      } else {
        const order = await tx.deliveryOrder.findUniqueOrThrow({ where: { id: orderId } });
        customerId = order.customerId;
        captainId = order.captainId;
      }

      const split = await this.getCancellationSplit(tx, cancellation.statusAtCancel);
      const captainAmount = captainId ? fee.percent(split.captainPercent) : Money.zero();
      const platformAmount = fee.sub(captainAmount);

      const lines = [
        {
          accountCode: ACCOUNT_CODES.CUSTOMER_RECEIVABLES,
          debit: fee,
          customerId,
          captainId: captainId ?? undefined,
          orderType,
          orderId,
          memo: 'Unpaid customer cancellation fee debt',
        },
        ...(captainAmount.isPositive() && captainId
          ? [
              {
                accountCode: ACCOUNT_CODES.CAPTAIN_ENTITLEMENTS_CONTROL,
                credit: captainAmount,
                captainId,
                customerId,
                orderType,
                orderId,
                memo: `Captain cancellation allocation (${split.captainPercent}%) - pending collection`,
              },
            ]
          : []),
        ...(platformAmount.isPositive()
          ? [
              {
                accountCode: ACCOUNT_CODES.CANCELLATION_REVENUE,
                credit: platformAmount,
                captainId: captainId ?? undefined,
                customerId,
                orderType,
                orderId,
                memo: `Platform cancellation revenue (${split.platformPercent}%)`,
              },
            ]
          : []),
      ];

      const key = idempotencyKey ?? `CANCELLATION_FEE:${cancellation.id}`;
      const postResult = await this.ledger.postTransaction(tx, {
        transactionType: FinancialTransactionType.CANCELLATION_FEE_ASSESSED,
        sourceType: 'CANCELLATION',
        sourceId: cancellation.id,
        idempotencyKey: key,
        description: `Cancellation fee assessed for ${orderType} ${orderId}`,
        lines,
      });

      const record = await tx.cancellationFeeRecord.create({
        data: {
          cancellationId: cancellation.id,
          orderType,
          orderId,
          customerId,
          captainId,
          feeAmount: fee.toPrismaDecimal(),
          captainSharePercent: new Prisma.Decimal((captainId ? split.captainPercent : 0).toFixed(2)),
          platformSharePercent: new Prisma.Decimal((captainId ? split.platformPercent : 100).toFixed(2)),
          captainAmount: captainAmount.toPrismaDecimal(),
          platformAmount: platformAmount.toPrismaDecimal(),
          currency: CURRENCY_EGP,
          status: CancellationFeeStatus.ASSESSED,
          assessedTxId: postResult.transaction.id,
        },
      });

      await this.projections.updateCustomerDebt(tx, customerId, {
        outstandingDebtDelta: fee,
        totalAssessedFeesDelta: fee,
      });

      // Do NOT treat uncollected captain entitlement as cash held by platform!
      if (captainId && captainAmount.isPositive()) {
        await this.projections.updateCaptainWallet(tx, captainId, {
          economicEntitlementsDelta: captainAmount,
        });
      }

      return { idempotent: false, record, transaction: postResult.transaction };
    });
  }

  async collectCancellationFee(params: {
    recordId: string;
    actorUserId: string;
    method: CaptainPaymentMethod;
    idempotencyKey: string;
    requestId?: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id"::text, "status"::text FROM "cancellation_fee_records" WHERE "id" = ${params.recordId}::uuid FOR UPDATE
      `;
      if (!locked[0]) {
        throw new NotFoundException({ code: 'CANCELLATION_FEE_NOT_FOUND', message: 'Cancellation fee record not found' });
      }
      const record = await tx.cancellationFeeRecord.findUniqueOrThrow({ where: { id: params.recordId } });
      if (record.status === CancellationFeeStatus.COLLECTED) {
        return { idempotent: true, record };
      }
      if (record.status === CancellationFeeStatus.REVERSED) {
        throw new ConflictException({ code: 'FINANCIAL_REVERSAL_NOT_ALLOWED', message: 'Fee record was reversed' });
      }

      const fee = Money.fromDecimal(record.feeAmount);
      const captainAmount = Money.fromDecimal(record.captainAmount);
      const assetAccount =
        params.method === CaptainPaymentMethod.BANK_TRANSFER
          ? ACCOUNT_CODES.BANK_ASSET
          : params.method === CaptainPaymentMethod.E_WALLET_TRANSFER
            ? ACCOUNT_CODES.EWALLET_ASSET
            : ACCOUNT_CODES.CASH_ON_HAND;

      const lines = [
        {
          accountCode: assetAccount,
          debit: fee,
          customerId: record.customerId,
          orderType: record.orderType,
          orderId: record.orderId,
          memo: `Collected customer cancellation debt via ${params.method}`,
        },
        {
          accountCode: ACCOUNT_CODES.CUSTOMER_RECEIVABLES,
          credit: fee,
          customerId: record.customerId,
          orderType: record.orderType,
          orderId: record.orderId,
          memo: 'Clear customer cancellation receivable',
        },
        ...(record.captainId && captainAmount.isPositive()
          ? [
              {
                accountCode: ACCOUNT_CODES.CAPTAIN_ENTITLEMENTS_CONTROL,
                debit: captainAmount,
                captainId: record.captainId,
                orderType: record.orderType,
                orderId: record.orderId,
                memo: 'Transfer collected captain cancellation share to platform payable',
              },
              {
                accountCode: ACCOUNT_CODES.CAPTAIN_PAYABLES_HELD,
                credit: captainAmount,
                captainId: record.captainId,
                orderType: record.orderType,
                orderId: record.orderId,
                memo: 'Captain cancellation share now actually held by platform',
              },
            ]
          : []),
      ];

      const postResult = await this.ledger.postTransaction(tx, {
        transactionType: FinancialTransactionType.CANCELLATION_FEE_COLLECTED,
        sourceType: 'CANCELLATION_FEE_RECORD',
        sourceId: record.id,
        idempotencyKey: params.idempotencyKey,
        description: `Collected cancellation fee ${record.id}`,
        createdByUserId: params.actorUserId,
        lines,
      });

      const updated = await tx.cancellationFeeRecord.update({
        where: { id: record.id },
        data: {
          status: CancellationFeeStatus.COLLECTED,
          collectedTxId: postResult.transaction.id,
        },
      });

      await this.projections.updateCustomerDebt(tx, record.customerId, {
        outstandingDebtDelta: fee.negate(),
        totalCollectedFeesDelta: fee,
      });

      if (record.captainId && captainAmount.isPositive()) {
        await this.projections.updateCaptainWallet(tx, record.captainId, {
          heldByPlatformDelta: captainAmount,
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: params.actorUserId,
          actorRole: 'ADMIN',
          action: 'CANCELLATION_FEE_COLLECTED',
          targetType: 'CancellationFeeRecord',
          targetId: record.id,
          beforeJson: { status: record.status },
          afterJson: { status: CancellationFeeStatus.COLLECTED, collectedTxId: postResult.transaction.id },
          requestId: params.requestId,
        },
      });

      return { idempotent: false, record: updated, transaction: postResult.transaction };
    });
  }

  async reverseTransactionWithProjections(params: {
    transactionId: string;
    actorUserId: string;
    reason: string;
    idempotencyKey: string;
    requestId?: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const result = await this.ledger.reverseTransaction(tx, params);
      if (result.idempotent) {
        return result;
      }

      const original = result.originalTransaction!;
      const amount = Money.fromDecimal(original.totalAmount);

      if (original.transactionType === FinancialTransactionType.CAPTAIN_PAYMENT_CONFIRMED) {
        const lockedPayments = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"::text FROM "captain_payments"
          WHERE "financial_transaction_id" = ${original.id}::uuid
          FOR UPDATE
        `;
        const payment = lockedPayments[0]
          ? await tx.captainPayment.findUnique({ where: { id: lockedPayments[0].id } })
          : null;
        if (payment) {
          const allocated = Money.fromDecimal(payment.allocatedAmount);
          const excess = amount.sub(allocated);

          await tx.captainPayment.update({
            where: { id: payment.id },
            data: { status: CaptainPaymentStatus.REVERSED },
          });

          await tx.paymentAllocation.updateMany({
            where: { paymentId: payment.id, reversedAt: null },
            data: {
              reversedAt: new Date(),
              reversalTransactionId: result.reversalTransaction.id,
            },
          });

          await this.projections.updateCaptainWallet(tx, payment.captainId, {
            platformDebtDelta: allocated,
            heldByPlatformDelta: excess.isPositive() ? excess.negate() : Money.zero(),
            totalConfirmedPaymentsDelta: amount.negate(),
          });
        }
      } else if (original.transactionType === FinancialTransactionType.RIDE_COMMISSION || original.transactionType === FinancialTransactionType.DELIVERY_COMMISSION) {
        const snap = await tx.commissionSnapshot.findFirst({
          where: { financialTransactionId: original.id },
        });
        if (snap) {
          const fare = Money.fromDecimal(snap.baseAmount);
          const commission = Money.fromDecimal(snap.commissionAmount);
          const net = Money.fromDecimal(snap.captainNetAmount);
          await this.projections.updateCaptainWallet(tx, snap.captainId, {
            economicEntitlementsDelta: net.negate(),
            directCashCollectedDelta: fare.negate(),
            platformDebtDelta: commission.negate(),
          });
        }
      } else if (original.transactionType === FinancialTransactionType.CANCELLATION_FEE_ASSESSED) {
        const feeRecord = await tx.cancellationFeeRecord.findFirst({
          where: { assessedTxId: original.id },
        });
        if (feeRecord) {
          const fee = Money.fromDecimal(feeRecord.feeAmount);
          const capAmt = Money.fromDecimal(feeRecord.captainAmount);
          await tx.cancellationFeeRecord.update({
            where: { id: feeRecord.id },
            data: { status: CancellationFeeStatus.REVERSED },
          });
          await this.projections.updateCustomerDebt(tx, feeRecord.customerId, {
            outstandingDebtDelta: fee.negate(),
            totalAssessedFeesDelta: fee.negate(),
          });
          if (feeRecord.captainId && capAmt.isPositive()) {
            await this.projections.updateCaptainWallet(tx, feeRecord.captainId, {
              economicEntitlementsDelta: capAmt.negate(),
            });
          }
        }
      }

      return result;
    });
  }
}
