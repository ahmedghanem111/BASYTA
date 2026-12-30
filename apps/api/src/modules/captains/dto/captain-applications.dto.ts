import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CaptainApplicationStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class CaptainApplicationPaginationQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({ enum: CaptainApplicationStatus })
  @IsOptional()
  @IsEnum(CaptainApplicationStatus)
  status?: CaptainApplicationStatus;

  @ApiPropertyOptional({ description: 'Partial Egyptian mobile number search' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;
}

export class CaptainApplicationDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ example: 'National ID image is unreadable' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  rejectionReason?: string;
}
