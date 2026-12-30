import { Injectable, NotFoundException } from '@nestjs/common';
import { UpdateCustomerProfileDto, UpdateUserMeDto } from './dto/users.dto';
import { UsersRepository } from './users.repository';

@Injectable()
export class UsersService {
  constructor(private readonly usersRepo: UsersRepository) {}

  async getMe(userId: string) {
    const user = await this.usersRepo.findPublicUserById(userId);
    if (!user) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }
    return user;
  }

  async updateMe(userId: string, dto: UpdateUserMeDto) {
    await this.getMe(userId);
    if (dto.preferredLang) {
      return this.usersRepo.updatePreferredLang(userId, dto.preferredLang);
    }
    return this.getMe(userId);
  }

  async getMyCustomerProfile(userId: string) {
    const profile = await this.usersRepo.findCustomerProfile(userId);
    if (!profile) {
      throw new NotFoundException({ code: 'CUSTOMER_PROFILE_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }
    const maxDueLimit = await this.usersRepo.getMaxCustomerDueLimit();
    const dueAmount = Number(profile.customerDueBalance);
    return {
      ...profile,
      customerDueBalance: profile.customerDueBalance.toString(),
      ratingAvg: profile.ratingAvg.toString(),
      maxDueLimit,
      isBlockedByDueLimit: dueAmount >= maxDueLimit,
    };
  }

  async updateMyCustomerProfile(userId: string, dto: UpdateCustomerProfileDto) {
    await this.usersRepo.upsertCustomerProfile(userId, dto.fullName);
    return this.getMyCustomerProfile(userId);
  }
}
