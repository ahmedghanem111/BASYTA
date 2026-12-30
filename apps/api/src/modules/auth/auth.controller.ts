import { Body, Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { RateLimit } from '../../common/decorators/auth.decorators';
import { RateLimitGuard } from '../../common/guards/rate-limit.guard';
import { AuthService } from './auth.service';
import { AdminLoginDto, RefreshTokenDto, RequestOtpDto, VerifyOtpDto } from './dto/auth.dto';

@ApiTags('Auth')
@Controller('auth')
@UseGuards(RateLimitGuard)
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('otp/request')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ max: 10, windowMs: 60_000, keyPrefix: 'otp_req' })
  @ApiOperation({ summary: 'Request 4-digit OTP for Customer or Captain login' })
  requestOtp(@Body() dto: RequestOtpDto, @Req() req: Request) {
    return this.authService.requestOtp(dto, req.ip);
  }

  @Post('otp/verify')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ max: 15, windowMs: 60_000, keyPrefix: 'otp_verify' })
  @ApiOperation({ summary: 'Verify 4-digit OTP and issue Access + Refresh tokens' })
  verifyOtp(@Body() dto: VerifyOtpDto, @Req() req: Request) {
    return this.authService.verifyOtp(dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('admin/login')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ max: 10, windowMs: 60_000, keyPrefix: 'admin_login' })
  @ApiOperation({ summary: 'Admin login with email and password' })
  adminLogin(@Body() dto: AdminLoginDto, @Req() req: Request) {
    return this.authService.adminLogin(dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @RateLimit({ max: 30, windowMs: 60_000, keyPrefix: 'auth_refresh' })
  @ApiOperation({ summary: 'Rotate Refresh Token and issue new Access + Refresh pair' })
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    return this.authService.refreshSession(dto.refreshToken, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke refresh session token' })
  logout(@Body() dto: RefreshTokenDto) {
    return this.authService.logout(dto.refreshToken);
  }
}
