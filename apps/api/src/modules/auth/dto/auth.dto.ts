import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsNotEmpty, IsString, Matches, MinLength } from 'class-validator';

export enum OtpLoginRole {
  CUSTOMER = 'CUSTOMER',
  CAPTAIN = 'CAPTAIN',
}

export class RequestOtpDto {
  @ApiProperty({ example: '+201000000001' })
  @IsString()
  @Matches(/^\+?[1-9]\d{7,14}$/, { message: 'Invalid E.164 phone number' })
  phone!: string;

  @ApiProperty({ enum: OtpLoginRole, example: OtpLoginRole.CUSTOMER })
  @IsEnum(OtpLoginRole)
  role!: OtpLoginRole;
}

export class VerifyOtpDto {
  @ApiProperty({ example: '+201000000001' })
  @IsString()
  @Matches(/^\+?[1-9]\d{7,14}$/)
  phone!: string;

  @ApiProperty({ example: '1234' })
  @IsString()
  @Matches(/^\d{4}$/, { message: 'OTP must be exactly 4 digits' })
  otp!: string;

  @ApiProperty({ enum: OtpLoginRole, example: OtpLoginRole.CUSTOMER })
  @IsEnum(OtpLoginRole)
  role!: OtpLoginRole;
}

export class AdminLoginDto {
  @ApiProperty({ example: 'admin@basyta.example' })
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;
}

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  refreshToken!: string;
}
