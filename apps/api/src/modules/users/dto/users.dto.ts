import { ApiPropertyOptional } from '@nestjs/swagger';
import { SupportedLang } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateUserMeDto {
  @ApiPropertyOptional({ enum: SupportedLang })
  @IsOptional()
  @IsEnum(SupportedLang)
  preferredLang?: SupportedLang;
}

export class UpdateCustomerProfileDto {
  @ApiPropertyOptional({ example: 'أحمد محمد' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  fullName?: string;
}
