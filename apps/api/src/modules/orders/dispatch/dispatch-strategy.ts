import { Injectable } from '@nestjs/common';
import { CaptainApprovalStatus, CaptainAvailability, UserStatus, VehicleType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

export const DISPATCH_STRATEGY = Symbol('DISPATCH_STRATEGY');

export interface EligibleCaptainCriteria {
  vehicleType?: VehicleType;
}

export interface DispatchStrategyInterface {
  /**
   * Selects eligible captains deterministically without claiming GPS proximity
   * (Live Tracking is deferred to a later phase).
   */
  selectEligibleCaptains(criteria: EligibleCaptainCriteria): Promise<Array<{ captainId: string }>>;
}

@Injectable()
export class DeterministicEligibleCaptainStrategy implements DispatchStrategyInterface {
  constructor(private readonly prisma: PrismaService) {}

  async selectEligibleCaptains(criteria: EligibleCaptainCriteria): Promise<Array<{ captainId: string }>> {
    const captains = await this.prisma.captainProfile.findMany({
      where: {
        approvalStatus: CaptainApprovalStatus.APPROVED,
        availability: CaptainAvailability.AVAILABLE,
        user: { status: UserStatus.ACTIVE },
        activeAssignment: { is: null },
        ...(criteria.vehicleType ? { vehicleType: criteria.vehicleType } : {}),
      },
      select: { userId: true },
      orderBy: [{ ratingAvg: 'desc' }, { createdAt: 'asc' }, { userId: 'asc' }],
    });

    return captains.map((c) => ({ captainId: c.userId }));
  }
}
