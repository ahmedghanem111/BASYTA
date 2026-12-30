import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import {
  AuthenticatedPrincipal,
  CurrentUser,
  Permissions,
  Roles,
} from '../../common/decorators/auth.decorators';
import { JwtAuthGuard, PermissionsGuard, RolesGuard } from '../../common/guards/auth.guards';
import { RequestWithCorrelation } from '../../common/middleware/correlation-id.middleware';
import { AdminService } from './admin.service';
import {
  CaptainDecisionDto,
  MobileSearchPaginationQueryDto,
  PaginationQueryDto,
  UpdateCustomerStatusDto,
  UpdatePlatformSettingDto,
} from './dto/admin.dto';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('customers')
  @Permissions('customers:read')
  @ApiOperation({ summary: 'List registered customers, optionally searched by mobile number' })
  listCustomers(@Query() query: MobileSearchPaginationQueryDto) {
    return this.adminService.listCustomers(query);
  }

  @Patch('customers/:id/status')
  @Permissions('customers:manage')
  @ApiOperation({ summary: 'Activate or suspend a customer account' })
  updateCustomerStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerStatusDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.adminService.updateCustomerStatus(principal.userId, id, dto.status, req.correlationId);
  }

  @Get('captains')
  @Permissions('captains:read')
  @ApiOperation({ summary: 'List captains and their verification documents, optionally searched by mobile number' })
  listCaptains(@Query() query: MobileSearchPaginationQueryDto) {
    return this.adminService.listCaptains(query);
  }

  @Patch('captains/:id/decision')
  @Permissions('captains:approve')
  @ApiOperation({ summary: 'Approve, reject, or suspend a captain' })
  decideCaptain(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CaptainDecisionDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.adminService.decideCaptain(principal.userId, id, dto, req.correlationId);
  }

  @Get('audit-logs')
  @Permissions('audit:read')
  @ApiOperation({ summary: 'List append-only audit logs' })
  listAuditLogs(@Query() query: PaginationQueryDto) {
    return this.adminService.listAuditLogs(query);
  }

  @Get('settings')
  @Permissions('settings:read')
  @ApiOperation({ summary: 'List platform configuration settings' })
  listSettings() {
    return this.adminService.listSettings();
  }

  @Patch('settings/:key')
  @Permissions('settings:manage')
  @ApiOperation({ summary: 'Update a platform configuration setting' })
  updateSetting(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('key') key: string,
    @Body() dto: UpdatePlatformSettingDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.adminService.updateSetting(principal.userId, key, dto, req.correlationId);
  }
}
