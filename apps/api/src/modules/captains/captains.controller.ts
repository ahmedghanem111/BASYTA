import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CaptainDocType, UserRole } from '@prisma/client';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Roles,
} from '../../common/decorators/auth.decorators';
import { JwtAuthGuard, RolesGuard } from '../../common/guards/auth.guards';
import {
  CaptainApplicationsService,
  MAX_CAPTAIN_APPLICATION_IMAGE_BYTES,
} from './captain-applications.service';
import { CaptainsService } from './captains.service';
import {
  ApplyCaptainDto,
  RegisterCaptainDocDto,
  RequestCaptainDocUploadDto,
  SubmitCaptainApplicationDto,
  UpdateCaptainAvailabilityDto,
} from './dto/captains.dto';

@ApiTags('Captains')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CAPTAIN)
@Controller('captains')
export class CaptainsController {
  constructor(
    private readonly captainsService: CaptainsService,
    private readonly captainApplicationsService: CaptainApplicationsService,
  ) {}

  @Post('applications')
  @ApiOperation({ summary: 'Submit a private Captain onboarding application' })
  submitApplication(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: SubmitCaptainApplicationDto,
  ) {
    return this.captainApplicationsService.submit(principal.userId, dto);
  }

  @Get('applications/me')
  @ApiOperation({
    summary: 'Get the authenticated Captain application without National ID or storage keys',
  })
  getMyApplication(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.captainApplicationsService.getMyContext(principal.userId);
  }

  @Post('applications/documents/:docType')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_CAPTAIN_APPLICATION_IMAGE_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @ApiOperation({ summary: 'Upload a private National ID image directly to the API' })
  uploadApplicationDocument(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('docType', new ParseEnumPipe(CaptainDocType)) docType: CaptainDocType,
    @UploadedFile()
    file: { buffer: Buffer; size: number; mimetype: string } | undefined,
  ) {
    return this.captainApplicationsService.uploadDocument(principal.userId, docType, file);
  }

  @Post('apply')
  @ApiOperation({ summary: 'Submit or update Captain onboarding profile (MOTORCYCLE / TRICYCLE)' })
  apply(@CurrentUser() principal: AuthenticatedPrincipal, @Body() dto: ApplyCaptainDto) {
    return this.captainsService.apply(principal.userId, dto);
  }

  @Get('me')
  @ApiOperation({ summary: 'Get authenticated Captain profile and approval status' })
  getMyProfile(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.captainsService.getMyProfile(principal.userId);
  }

  @Patch('me/availability')
  @ApiOperation({
    summary: 'Toggle Captain availability (only APPROVED captains can go AVAILABLE)',
  })
  updateAvailability(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: UpdateCaptainAvailabilityDto,
  ) {
    return this.captainsService.updateAvailability(principal.userId, dto);
  }

  @Post('documents/upload-url')
  @ApiOperation({ summary: 'Get signed upload URL for Captain verification document' })
  requestDocUploadUrl(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: RequestCaptainDocUploadDto,
  ) {
    return this.captainsService.requestDocumentUploadUrl(principal.userId, dto);
  }

  @Post('documents')
  @ApiOperation({ summary: 'Register uploaded Captain document metadata' })
  registerDocument(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: RegisterCaptainDocDto,
  ) {
    return this.captainsService.registerDocument(principal.userId, dto);
  }

  @Get('me/documents')
  @ApiOperation({ summary: 'List authenticated Captain documents' })
  listMyDocuments(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.captainsService.listMyDocuments(principal.userId);
  }
}
