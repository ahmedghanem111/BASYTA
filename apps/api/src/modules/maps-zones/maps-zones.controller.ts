import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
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
import {
  CreateServiceAreaDto,
  CreateServicePointDto,
  CreateServiceZoneDto,
  ListDestinationsQueryDto,
  UpdateServiceAreaDto,
  UpdateServicePointDto,
  UpdateServiceZoneDto,
  ValidateLocationDto,
} from './dto/maps-zones.dto';
import { MapsZonesService } from './maps-zones.service';

@ApiTags('Maps & Zones')
@Controller('maps')
export class MapsZonesController {
  constructor(private readonly service: MapsZonesService) {}

  @Get('zones')
  @ApiOperation({ summary: 'List active service zones' })
  listZones() {
    return this.service.listPublicZones();
  }

  @Get('destinations')
  @ApiOperation({ summary: 'List active destination points with search and pagination' })
  listDestinations(@Query() query: ListDestinationsQueryDto) {
    return this.service.listPublicDestinations(query);
  }

  @Post('validate-location')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate pickup coordinates against active ServiceZones (OD-021)' })
  validateLocation(@Body() dto: ValidateLocationDto) {
    return this.service.validateLocation(dto.lat, dto.lng);
  }
}

@ApiTags('Admin Geography')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminGeographyController {
  constructor(private readonly service: MapsZonesService) {}

  @Get('areas')
  @Permissions('geography:read')
  @ApiOperation({ summary: 'List all service areas (Admin)' })
  listAreas() {
    return this.service.listAdminAreas();
  }

  @Post('areas')
  @Permissions('geography:manage')
  @ApiOperation({ summary: 'Create service area (Admin)' })
  createArea(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateServiceAreaDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.service.createArea(principal.userId, dto, req.correlationId);
  }

  @Patch('areas/:id')
  @Permissions('geography:manage')
  @ApiOperation({ summary: 'Update or deactivate service area (Admin)' })
  updateArea(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServiceAreaDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.service.updateArea(principal.userId, id, dto, req.correlationId);
  }

  @Get('zones')
  @Permissions('geography:read')
  @ApiOperation({ summary: 'List all service zones (Admin)' })
  listZones() {
    return this.service.listAdminZones();
  }

  @Post('zones')
  @Permissions('geography:manage')
  @ApiOperation({ summary: 'Create PostGIS service zone with GeoJSON boundary validation (Admin)' })
  createZone(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateServiceZoneDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.service.createZone(principal.userId, dto, req.correlationId);
  }

  @Patch('zones/:id')
  @Permissions('geography:manage')
  @ApiOperation({ summary: 'Update or deactivate service zone (Admin)' })
  updateZone(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServiceZoneDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.service.updateZone(principal.userId, id, dto, req.correlationId);
  }

  @Get('destinations')
  @Permissions('geography:read')
  @ApiOperation({ summary: 'List all destination points (Admin)' })
  listDestinations(@Query() query: ListDestinationsQueryDto) {
    return this.service.listAdminDestinations(query);
  }

  @Post('destinations')
  @Permissions('geography:manage')
  @ApiOperation({ summary: 'Create approved destination point (Admin)' })
  createDestination(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateServicePointDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.service.createDestination(principal.userId, dto, req.correlationId);
  }

  @Patch('destinations/:id')
  @Permissions('geography:manage')
  @ApiOperation({ summary: 'Update or deactivate destination point (Admin)' })
  updateDestination(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServicePointDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.service.updateDestination(principal.userId, id, dto, req.correlationId);
  }
}
