import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole, UserStatus } from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import {
  computeOtpHmac,
  generateFourDigitOtp,
  parseDurationToSeconds,
  sha256Hex,
  signJwtHs256,
  verifyOtpHmac,
  verifyPasswordScrypt,
} from '../../common/crypto/crypto.util';
import { AuditService } from '../audit/audit.service';
import { ConnectionRegistryService } from '../realtime/connection-registry.service';
import { AuthRepository } from './auth.repository';
import { AdminLoginDto, OtpLoginRole, RequestOtpDto, VerifyOtpDto } from './dto/auth.dto';
import { SMS_PROVIDER, SmsProvider } from './providers/sms.provider';

const OTP_PURPOSE_AUTH = 'AUTH_LOGIN';
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_RESENDS = 5;

export interface AuthTokenPair {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  user: {
    id: string;
    role: UserRole;
    preferredLang: string;
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly authRepo: AuthRepository,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    @Inject(SMS_PROVIDER) private readonly smsProvider: SmsProvider,
    @Optional() private readonly connectionRegistry?: ConnectionRegistryService,
  ) {}

  async requestOtp(dto: RequestOtpDto, ipAddress?: string): Promise<{ cooldownSeconds: number }> {
    const existing = await this.authRepo.findLatestActiveChallenge(dto.phone, OTP_PURPOSE_AUTH);
    const now = Date.now();

    if (existing) {
      const elapsed = now - existing.lastSentAt.getTime();
      if (elapsed < OTP_RESEND_COOLDOWN_MS) {
        throw new HttpException(
          { code: 'OTP_RESEND_COOLDOWN', messageKey: 'common.errorGeneric' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (existing.resendCount >= OTP_MAX_RESENDS) {
        throw new HttpException(
          { code: 'OTP_RESEND_LIMIT_EXCEEDED', messageKey: 'common.errorGeneric' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const resendCount = existing ? existing.resendCount + 1 : 0;
    await this.authRepo.invalidateOpenChallenges(dto.phone, OTP_PURPOSE_AUTH);

    const otp = generateFourDigitOtp();
    const salt = randomBytes(16).toString('hex');
    const secret = this.configService.getOrThrow<string>('OTP_HMAC_SECRET_CURRENT');
    const otpHmac = computeOtpHmac(secret, OTP_PURPOSE_AUTH, dto.phone, salt, otp);

    await this.authRepo.createOtpChallenge({
      phone: dto.phone,
      purpose: OTP_PURPOSE_AUTH,
      salt,
      otpHmac,
      expiresAt: new Date(now + OTP_TTL_MS),
      resendCount,
    });

    await this.smsProvider.sendOtp({ phone: dto.phone, otp, purpose: OTP_PURPOSE_AUTH });

    await this.auditService.log({
      actorRole: dto.role,
      action: 'AUTH_OTP_REQUESTED',
      targetType: 'OtpChallenge',
      targetId: dto.phone,
      ipAddress,
    });

    return { cooldownSeconds: OTP_RESEND_COOLDOWN_MS / 1000 };
  }

  async verifyOtp(
    dto: VerifyOtpDto,
    meta: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthTokenPair> {
    const challenge = await this.authRepo.findLatestActiveChallenge(dto.phone, OTP_PURPOSE_AUTH);
    if (!challenge) {
      throw new UnauthorizedException({ code: 'OTP_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }

    if (challenge.expiresAt.getTime() <= Date.now()) {
      await this.authRepo.consumeChallengeAtomically(challenge.id);
      throw new UnauthorizedException({ code: 'OTP_EXPIRED', messageKey: 'common.errorGeneric' });
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      await this.authRepo.consumeChallengeAtomically(challenge.id);
      throw new HttpException(
        { code: 'OTP_MAX_ATTEMPTS_EXCEEDED', messageKey: 'common.errorGeneric' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const currentSecret = this.configService.getOrThrow<string>('OTP_HMAC_SECRET_CURRENT');
    const previousSecret = this.configService.get<string>('OTP_HMAC_SECRET_PREVIOUS');

    const isValid = verifyOtpHmac({
      currentSecret,
      previousSecret,
      purpose: OTP_PURPOSE_AUTH,
      targetId: dto.phone,
      salt: challenge.salt,
      otp: dto.otp,
      expectedHmac: challenge.otpHmac,
    });

    if (!isValid) {
      await this.authRepo.incrementChallengeAttempts(challenge.id);
      await this.auditService.log({
        actorRole: dto.role,
        action: 'AUTH_OTP_FAILED',
        targetType: 'OtpChallenge',
        targetId: dto.phone,
        ipAddress: meta.ipAddress,
      });
      throw new UnauthorizedException({ code: 'INVALID_OTP', messageKey: 'common.errorGeneric' });
    }

    const consumed = await this.authRepo.consumeChallengeAtomically(challenge.id);
    if (!consumed) {
      throw new UnauthorizedException({ code: 'OTP_ALREADY_USED', messageKey: 'common.errorGeneric' });
    }

    let user = await this.authRepo.findUserByPhone(dto.phone);
    if (!user) {
      user =
        dto.role === OtpLoginRole.CUSTOMER
          ? await this.authRepo.createCustomerUser(dto.phone)
          : await this.authRepo.createCaptainUser(dto.phone);
    } else if (user.role !== (dto.role as unknown as UserRole)) {
      throw new ForbiddenException({ code: 'ROLE_MISMATCH', messageKey: 'common.errorGeneric' });
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new ForbiddenException({ code: 'ACCOUNT_SUSPENDED', messageKey: 'common.errorGeneric' });
    }

    await this.auditService.log({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'AUTH_OTP_LOGIN_SUCCESS',
      targetType: 'User',
      targetId: user.id,
      ipAddress: meta.ipAddress,
    });

    return this.issueSessionTokens(user.id, user.role, user.preferredLang, [], meta);
  }

  async adminLogin(
    dto: AdminLoginDto,
    meta: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthTokenPair> {
    const user = await this.authRepo.findAdminByEmail(dto.email.toLowerCase().trim());
    if (!user || user.role !== UserRole.ADMIN || !user.passwordHash) {
      await this.auditService.log({
        actorRole: 'ADMIN',
        action: 'AUTH_ADMIN_LOGIN_FAILED',
        targetType: 'User',
        targetId: dto.email,
        ipAddress: meta.ipAddress,
      });
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', messageKey: 'common.errorGeneric' });
    }

    const passwordValid = await verifyPasswordScrypt(dto.password, user.passwordHash);
    if (!passwordValid) {
      await this.auditService.log({
        actorUserId: user.id,
        actorRole: 'ADMIN',
        action: 'AUTH_ADMIN_LOGIN_FAILED',
        targetType: 'User',
        targetId: user.id,
        ipAddress: meta.ipAddress,
      });
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', messageKey: 'common.errorGeneric' });
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new ForbiddenException({ code: 'ACCOUNT_SUSPENDED', messageKey: 'common.errorGeneric' });
    }

    const permissions = user.adminRole
      ? user.adminRole.permissions.map((rp) => rp.permission.code)
      : [];

    await this.auditService.log({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'AUTH_ADMIN_LOGIN_SUCCESS',
      targetType: 'User',
      targetId: user.id,
      ipAddress: meta.ipAddress,
    });

    return this.issueSessionTokens(user.id, user.role, user.preferredLang, permissions, meta);
  }

  async refreshSession(
    rawRefreshToken: string,
    meta: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthTokenPair> {
    if (!rawRefreshToken) {
      throw new BadRequestException({ code: 'MISSING_REFRESH_TOKEN', messageKey: 'common.errorGeneric' });
    }

    const tokenHash = sha256Hex(rawRefreshToken);
    const session = await this.authRepo.findRefreshSessionByHash(tokenHash);
    if (!session) {
      throw new UnauthorizedException({ code: 'INVALID_REFRESH_TOKEN', messageKey: 'common.errorGeneric' });
    }

    // Reuse detection: if a revoked token is presented again, revoke ALL sessions for this user.
    if (session.revokedAt !== null) {
      await this.authRepo.revokeAllUserSessions(session.userId);
      this.connectionRegistry?.disconnectUser(session.userId, 'SESSION_REVOKED');
      await this.auditService.log({
        actorUserId: session.userId,
        actorRole: session.user.role,
        action: 'AUTH_REFRESH_REUSE_DETECTED',
        targetType: 'RefreshSession',
        targetId: session.id,
        ipAddress: meta.ipAddress,
      });
      throw new UnauthorizedException({ code: 'REFRESH_TOKEN_REUSED', messageKey: 'common.errorGeneric' });
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      await this.authRepo.revokeRefreshSession(session.id);
      throw new UnauthorizedException({ code: 'REFRESH_TOKEN_EXPIRED', messageKey: 'common.errorGeneric' });
    }

    if (session.user.status === UserStatus.SUSPENDED) {
      await this.authRepo.revokeAllUserSessions(session.userId);
      this.connectionRegistry?.disconnectUser(session.userId, 'ACCOUNT_SUSPENDED');
      throw new ForbiddenException({ code: 'ACCOUNT_SUSPENDED', messageKey: 'common.errorGeneric' });
    }

    await this.authRepo.revokeRefreshSession(session.id);
    this.connectionRegistry?.disconnectSession(session.id, 'SESSION_ROTATED');
    const permissions =
      session.user.role === UserRole.ADMIN && session.user.adminRole
        ? session.user.adminRole.permissions.map((rp) => rp.permission.code)
        : [];

    return this.issueSessionTokens(
      session.userId,
      session.user.role,
      session.user.preferredLang,
      permissions,
      meta,
    );
  }

  async logout(rawRefreshToken: string, actorUserId?: string): Promise<{ loggedOut: true }> {
    const tokenHash = sha256Hex(rawRefreshToken);
    const session = await this.authRepo.findRefreshSessionByHash(tokenHash);
    if (session && (!actorUserId || session.userId === actorUserId)) {
      await this.authRepo.revokeRefreshSession(session.id);
      this.connectionRegistry?.disconnectSession(session.id, 'LOGOUT');
    }
    return { loggedOut: true };
  }

  private async issueSessionTokens(
    userId: string,
    role: UserRole,
    preferredLang: string,
    permissions: string[],
    meta: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthTokenPair> {
    const accessSecret = this.configService.getOrThrow<string>('JWT_ACCESS_SECRET');
    const accessTtl = this.configService.get<string>('JWT_ACCESS_TTL', '15m');
    const refreshTtl = this.configService.get<string>('JWT_REFRESH_TTL', '30d');

    const accessSeconds = parseDurationToSeconds(accessTtl, 900);
    const refreshSeconds = parseDurationToSeconds(refreshTtl, 30 * 86400);

    const sessionId = randomUUID();
    const accessToken = signJwtHs256(
      { sub: userId, sid: sessionId, role, permissions },
      accessSecret,
      accessSeconds,
    );
    const refreshToken = randomBytes(48).toString('base64url');
    const tokenHash = sha256Hex(refreshToken);

    await this.authRepo.createRefreshSession({
      id: sessionId,
      userId,
      tokenHash,
      expiresAt: new Date(Date.now() + refreshSeconds * 1000),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      accessToken,
      refreshToken,
      expiresInSeconds: accessSeconds,
      user: {
        id: userId,
        role,
        preferredLang,
      },
    };
  }
}
