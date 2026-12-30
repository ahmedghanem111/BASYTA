import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateRouteDto {
  @ApiProperty()
  @IsUUID()
  areaId!: string;

  @ApiProperty()
  @IsUUID()
  originZoneId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  originPointId?: string;

  @ApiProperty()
  @IsUUID()
  destinationPointId!: string;

  @ApiProperty({ enum: OrderType })
  @IsEnum(OrderType)
  serviceType!: OrderType;

  @ApiProperty({ example: 25.5, description: 'Fixed directional fare in EGP' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  fareAmount!: number;

  @ApiPropertyOptional({
    description: 'Admin-authored GeoJSON LineString only (OD-023)',
  })
  @IsOptional()
  @IsObject()
  adminRouteGeometry?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  descriptionAr?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  descriptionEn?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateRouteDto {
  @ApiPropertyOptional({ example: 30.0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  fareAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  adminRouteGeometry?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  descriptionAr?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  descriptionEn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ListRoutesQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  areaId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  originZoneId?: string;

  @ApiPropertyOptional({ enum: OrderType })
  @IsOptional()
  @IsEnum(OrderType)
  serviceType?: OrderType;
}

export class ValidateRoutePricingDto {
  @ApiProperty({ example: 30.715 })
  @Type(() => Number)
  @IsLatitude()
  pickupLat!: number;

  @ApiProperty({ example: 31.255 })
  @Type(() => Number)
  @IsLongitude()
  pickupLng!: number;

  @ApiProperty()
  @IsUUID()
  destinationPointId!: string;

  @ApiProperty({ enum: OrderType })
  @IsEnum(OrderType)
  serviceType!: OrderType;
}
