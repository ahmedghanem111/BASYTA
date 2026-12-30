import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class TrackingPaginationQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export const MAX_LOCATION_BATCH_POINTS = 50;
export const MAX_LOCATION_BATCH_BYTES = 65_536; // 64 KB

export class BatchLocationUploadDto {
  @ApiProperty({ enum: OrderType })
  @IsEnum(OrderType)
  orderType!: OrderType;

  @ApiProperty()
  @IsUUID()
  orderId!: string;

  @ApiProperty()
  @IsUUID()
  trackingSessionId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  batchId?: string;

  @ApiProperty({ type: [Object], maxItems: MAX_LOCATION_BATCH_POINTS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LOCATION_BATCH_POINTS)
  @IsObject({ each: true })
  points!: Array<Record<string, unknown>>;
}

export interface RejectedPointReason {
  locationSequence: string | null;
  code:
    | 'INVALID_SEQUENCE'
    | 'INVALID_TIMESTAMP'
    | 'POINT_TOO_OLD'
    | 'FUTURE_TIMESTAMP'
    | 'INVALID_COORDINATES'
    | 'ACCURACY_EXCEEDED'
    | 'INVALID_TELEMETRY';
}
