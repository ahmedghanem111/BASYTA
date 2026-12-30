import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import {
  computeOtpHmac,
  generateFourDigitOtp,
  verifyOtpHmac,
} from '../../../common/crypto/crypto.util';
import { PrismaService } from '../../../prisma/prisma.service';
import { SMS_PROVIDER, SmsProvider } from '../../auth/providers/sms.provider';

const POD_PURPOSE = 'DELIVERY_POD';
const POD_OTP_TTL_MS = 15 * 60 * 1000;
const POD_RESEND_COOLDOWN_MS = 60 * 1000;
const POD_MAX_RESENDS = 5;

@Injectable()
export class DeliveryProofOtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Inject(SMS_PROVIDER) private readonly smsProvider: SmsProvider,
  ) {}

  async issuePodOtp(deliveryOrderId: string, receiverPhone: string, isResend = false): Promise<void> {
    const existing = await this.prisma.deliveryProofOtp.findFirst({
      where: { deliveryOrderId, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    const now = Date.now();
    if (isResend && existing) {
      if (now - existing.lastSentAt.getTime() < POD_RESEND_COOLDOWN_MS) {
        throw new HttpException(
          { code: 'POD_OTP_RESEND_COOLDOWN', messageKey: 'common.errorGeneric' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (existing.resendCount >= POD_MAX_RESENDS) {
        throw new HttpException(
          { code: 'POD_OTP_RESEND_LIMIT', messageKey: 'common.errorGeneric' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    await this.prisma.deliveryProofOtp.updateMany({
      where: { deliveryOrderId, consumedAt: null },
      data: { consumedAt: new Date() },
    });

    const otp = generateFourDigitOtp();
    const salt = randomBytes(16).toString('hex');
    const secret = this.configService.getOrThrow<string>('OTP_HMAC_SECRET_CURRENT');
    const otpHmac = computeOtpHmac(secret, POD_PURPOSE, deliveryOrderId, salt, otp);

    await this.prisma.deliveryProofOtp.create({
      data: {
        deliveryOrderId,
        receiverPhone,
        salt,
        otpHmac,
        expiresAt: new Date(now + POD_OTP_TTL_MS),
        resendCount: isResend && existing ? existing.resendCount + 1 : 0,
      },
    });

    await this.smsProvider.sendOtp({
      phone: receiverPhone,
      otp,
      purpose: POD_PURPOSE,
    });
  }

  /**
   * Verifies and atomically consumes the 4-digit Delivery POD OTP inside a single-use guard.
   */
  async verifyAndConsumePodOtp(deliveryOrderId: string, otp: string): Promise<void> {
    const challenge = await this.prisma.deliveryProofOtp.findFirst({
      where: { deliveryOrderId, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    if (!challenge) {
      throw new UnauthorizedException({ code: 'POD_OTP_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }

    if (challenge.expiresAt.getTime() <= Date.now()) {
      await this.prisma.deliveryProofOtp.updateMany({
        where: { id: challenge.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      throw new UnauthorizedException({ code: 'POD_OTP_EXPIRED', messageKey: 'common.errorGeneric' });
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      await this.prisma.deliveryProofOtp.updateMany({
        where: { id: challenge.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      throw new HttpException(
        { code: 'POD_OTP_MAX_ATTEMPTS', messageKey: 'common.errorGeneric' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const currentSecret = this.configService.getOrThrow<string>('OTP_HMAC_SECRET_CURRENT');
    const previousSecret = this.configService.get<string>('OTP_HMAC_SECRET_PREVIOUS');

    const valid = verifyOtpHmac({
      currentSecret,
      previousSecret,
      purpose: POD_PURPOSE,
      targetId: deliveryOrderId,
      salt: challenge.salt,
      otp,
      expectedHmac: challenge.otpHmac,
    });

    if (!valid) {
      await this.prisma.deliveryProofOtp.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw new UnauthorizedException({ code: 'INVALID_POD_OTP', messageKey: 'common.errorGeneric' });
    }

    const consumed = await this.prisma.deliveryProofOtp.updateMany({
      where: {
        id: challenge.id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { consumedAt: new Date() },
    });

    if (consumed.count !== 1) {
      throw new UnauthorizedException({ code: 'POD_OTP_ALREADY_USED', messageKey: 'common.errorGeneric' });
    }
  }
}
