import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CaptainDocType, UserRole } from '@prisma/client';
import { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
  Roles,
} from '../../common/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard, RolesGuard } from '../../common/guards/auth.guards';
import { RequestWithCorrelation } from '../../common/middleware/correlation-id.middleware';
import { AuditService } from '../audit/audit.service';
import { CaptainApplicationsService } from './captain-applications.service';
import {
  CaptainApplicationDecisionDto,
  CaptainApplicationPaginationQueryDto,
} from './dto/captain-applications.dto';

@ApiTags('Admin Captain Applications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/captain-applications')
export class CaptainApplicationsAdminController {
  constructor(
    private readonly applicationsService: CaptainApplicationsService,
    private readonly auditService: AuditService,
  ) {}

  @Get()
  @Permissions('captains:read')
  @ApiOperation({ summary: 'List Captain applications without National IDs or storage keys' })
  list(@Query() query: CaptainApplicationPaginationQueryDto) {
    return this.applicationsService.listForAdmin(query);
  }

  @Get(':id')
  @Permissions('captains:read')
  @ApiOperation({
    summary: 'Get a reviewed application and National ID for an authorized administrator',
  })
  getOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.applicationsService.getForAdmin(id);
  }

  @Patch(':id/decision')
  @Permissions('captains:approve')
  @ApiOperation({ summary: 'Approve or reject an application atomically' })
  async decide(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CaptainApplicationDecisionDto,
    @Req() req: RequestWithCorrelation,
  ) {
    const updated = await this.applicationsService.decide(
      id,
      principal.userId,
      dto.status,
      dto.rejectionReason,
    );
    await this.auditService.log({
      actorUserId: principal.userId,
      actorRole: 'ADMIN',
      action: 'ADMIN_CAPTAIN_APPLICATION_DECISION',
      targetType: 'CaptainApplication',
      targetId: id,
      afterJson: { status: updated.status },
      requestId: req.correlationId,
    });
    return updated;
  }

  @Get(':id/documents/:docType')
  @Permissions('captains:read')
  @ApiOperation({ summary: 'Stream a private application document to an authorized admin' })
  async streamDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docType', new ParseEnumPipe(CaptainDocType)) docType: CaptainDocType,
    @Res() response: Response,
  ): Promise<void> {
    const { document, stream } = await this.applicationsService.getDocumentForAdmin(id, docType);
    const extension = document.mimeType === 'image/jpeg' ? 'jpg' : document.mimeType.split('/')[1];
    response.setHeader('Content-Type', document.mimeType);
    response.setHeader('Content-Length', document.sizeBytes);
    response.setHeader(
      'Content-Disposition',
      `inline; filename="${docType.toLowerCase()}.${extension}"`,
    );
    response.setHeader('Cache-Control', 'private, no-store, max-age=0');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    await pipeline(stream, response);
  }
}
