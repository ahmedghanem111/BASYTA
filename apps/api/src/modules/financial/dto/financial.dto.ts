import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CaptainPaymentMethod, CaptainPaymentStatus, SettlementObjectionStatus, SettlementStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  MinLength,
} from 'class-validator';

export class FinancialPaginationDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class SubmitCaptainPaymentDto {
  @ApiProperty({ example: '150.00' })
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, { message: 'Amount must be a positive decimal with up to 2 decimal places' })
  amount!: string;

  @ApiProperty({ enum: CaptainPaymentMethod })
  @IsEnum(CaptainPaymentMethod)
  method!: CaptainPaymentMethod;

  @ApiPropertyOptional({ example: 'TRX-998877' })
  @IsOptional()
  @IsString()
  reference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  proofStorageKey?: string;

  @ApiProperty({ example: 'pay-idem-001' })
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class RecordCashHandoverDto {
  @ApiProperty()
  @IsUUID()
  captainId!: string;

  @ApiProperty({ example: '100.00' })
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  amount!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reference?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class ConfirmPaymentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class RejectPaymentDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class CollectCancellationFeeDto {
  @ApiProperty({ enum: CaptainPaymentMethod })
  @IsEnum(CaptainPaymentMethod)
  method!: CaptainPaymentMethod;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class ReverseTransactionDto {
  @ApiProperty()
  @IsUUID()
  transactionId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class UpdateFinancialSettingDto {
  @ApiPropertyOptional({ description: 'Rate percent for commission settings (0-100)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  ratePercent?: number;

  @ApiPropertyOptional({ description: 'EGP amount for threshold/fee/limit settings' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount?: number | null;
}

export class SubmitObjectionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  settlementItemId?: string;

  @ApiProperty()
  @IsString()
  @MinLength(5)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  evidenceStorageKey?: string;
}

export class ResolveObjectionDto {
  @ApiProperty({ enum: ['ACCEPTED', 'REJECTED'] })
  @IsEnum(['ACCEPTED', 'REJECTED'])
  decision!: 'ACCEPTED' | 'REJECTED';

  @ApiProperty()
  @IsString()
  @MinLength(3)
  decisionReason!: string;

  @ApiPropertyOptional({ example: '25.00' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/)
  adjustmentAmount?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class ApproveSettlementDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  approvalNotes?: string;
}

export class AdminPaymentsFilterDto extends FinancialPaginationDto {
  @ApiPropertyOptional({ enum: CaptainPaymentStatus })
  @IsOptional()
  @IsEnum(CaptainPaymentStatus)
  status?: CaptainPaymentStatus;
}

export class AdminSettlementsFilterDto extends FinancialPaginationDto {
  @ApiPropertyOptional({ enum: SettlementStatus })
  @IsOptional()
  @IsEnum(SettlementStatus)
  status?: SettlementStatus;
}

export class AdminObjectionsFilterDto extends FinancialPaginationDto {
  @ApiPropertyOptional({ enum: SettlementObjectionStatus })
  @IsOptional()
  @IsEnum(SettlementObjectionStatus)
  status?: SettlementObjectionStatus;
}
