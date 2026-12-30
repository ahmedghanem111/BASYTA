import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryPayer, OrderType, VehicleType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateRideOrderDto {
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

  @ApiPropertyOptional({ enum: VehicleType })
  @IsOptional()
  @IsEnum(VehicleType)
  vehicleType?: VehicleType;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class CreateDeliveryOrderDto {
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

  @ApiProperty({ enum: VehicleType })
  @IsEnum(VehicleType)
  vehicleType!: VehicleType;

  @ApiProperty({ example: 'طلب بقالة من سوبر ماركت السلام' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  deliveryDescription!: string;

  @ApiProperty({ example: 'أحمد' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  senderName!: string;

  @ApiProperty({ example: '+201000000001' })
  @IsString()
  @Matches(/^\+?[1-9]\d{7,14}$/)
  senderPhone!: string;

  @ApiProperty({ example: 'محمود' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  receiverName!: string;

  @ApiProperty({ example: '+201000000002' })
  @IsString()
  @Matches(/^\+?[1-9]\d{7,14}$/)
  receiverPhone!: string;

  @ApiProperty({ enum: DeliveryPayer })
  @IsEnum(DeliveryPayer)
  payer!: DeliveryPayer;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  instructions?: string;
}

export enum CaptainRideTransitionTarget {
  CAPTAIN_ARRIVING = 'CAPTAIN_ARRIVING',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
}

export class UpdateRideStatusDto {
  @ApiProperty({ enum: CaptainRideTransitionTarget })
  @IsEnum(CaptainRideTransitionTarget)
  status!: CaptainRideTransitionTarget;
}

export enum CaptainDeliveryTransitionTarget {
  CAPTAIN_GOING_TO_PICKUP = 'CAPTAIN_GOING_TO_PICKUP',
  PACKAGE_PICKED_UP = 'PACKAGE_PICKED_UP',
  IN_DELIVERY = 'IN_DELIVERY',
}

export class UpdateDeliveryStatusDto {
  @ApiProperty({ enum: CaptainDeliveryTransitionTarget })
  @IsEnum(CaptainDeliveryTransitionTarget)
  status!: CaptainDeliveryTransitionTarget;
}

export class CompleteDeliveryDto {
  @ApiProperty({ example: '1234', description: '4-digit Receiver POD OTP' })
  @IsString()
  @Matches(/^\d{4}$/)
  podOtp!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  podPhotoStorageKey?: string;
}

export class RequestPodPhotoUploadDto {
  @ApiProperty({ example: 'pod_photo.jpg' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  filename!: string;

  @ApiProperty({ example: 'image/jpeg' })
  @IsString()
  @IsNotEmpty()
  contentType!: string;
}

export class CancelOrderDto {
  @ApiProperty({ example: 'تأخر الكابتن' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

export class AdminSearchOrdersQueryDto {
  @ApiPropertyOptional({ enum: OrderType })
  @IsOptional()
  @IsEnum(OrderType)
  orderType?: OrderType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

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
