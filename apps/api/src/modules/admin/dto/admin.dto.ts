import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CaptainApprovalStatus, UserStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class PaginationQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

}

export class MobileSearchPaginationQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Egyptian mobile number in local or international format' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;
}

export class UpdateCustomerStatusDto {
  @ApiProperty({ enum: UserStatus })
  @IsEnum(UserStatus)
  status!: UserStatus;
}

export class CaptainDecisionDto {
  @ApiProperty({ enum: CaptainApprovalStatus })
  @IsEnum(CaptainApprovalStatus)
  approvalStatus!: CaptainApprovalStatus;

  @ApiPropertyOptional({ example: 'Missing clear driver license photo' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  rejectionReason?: string;
}

export class UpdatePlatformSettingDto {
  @ApiProperty({ example: { ratePercent: 10 } })
  @IsObject()
  valueJson!: Record<string, unknown>;
}
