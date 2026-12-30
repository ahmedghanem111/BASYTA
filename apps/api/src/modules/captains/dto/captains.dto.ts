import { ApiProperty } from '@nestjs/swagger';
import { CaptainAvailability, CaptainDocType, VehicleType } from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class ApplyCaptainDto {
  @ApiProperty({ example: 'محمود علي' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  fullName!: string;

  @ApiProperty({ enum: VehicleType, example: VehicleType.MOTORCYCLE })
  @IsEnum(VehicleType)
  vehicleType!: VehicleType;
}

export class UpdateCaptainAvailabilityDto {
  @ApiProperty({ enum: CaptainAvailability })
  @IsEnum(CaptainAvailability)
  availability!: CaptainAvailability;
}

export class RequestCaptainDocUploadDto {
  @ApiProperty({ enum: CaptainDocType })
  @IsEnum(CaptainDocType)
  docType!: CaptainDocType;

  @ApiProperty({ example: 'national_id_front.jpg' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  filename!: string;

  @ApiProperty({ example: 'image/jpeg' })
  @IsString()
  @IsNotEmpty()
  contentType!: string;
}

export class RegisterCaptainDocDto {
  @ApiProperty({ enum: CaptainDocType })
  @IsEnum(CaptainDocType)
  docType!: CaptainDocType;

  @ApiProperty({ example: 'private/captain-docs/userId/1234_id.jpg' })
  @IsString()
  @IsNotEmpty()
  storageKey!: string;
}

export class SubmitCaptainApplicationDto {
  @ApiProperty({ example: 'محمود علي' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  fullName!: string;

  @ApiProperty({ example: '29801011234567', description: '14-digit Egyptian National ID' })
  @IsString()
  @Matches(/^[0-9]{14}$/)
  nationalId!: string;

  @ApiProperty({ enum: VehicleType, example: VehicleType.MOTORCYCLE })
  @IsEnum(VehicleType)
  vehicleType!: VehicleType;
}

export class DecideCaptainApplicationDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @ApiProperty({ required: false, example: 'صورة الهوية غير واضحة' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  rejectionReason?: string;
}
