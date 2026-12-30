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
  CreateRouteDto,
  ListRoutesQueryDto,
  UpdateRouteDto,
  ValidateRoutePricingDto,
} from './dto/pricing.dto';
import { PricingService } from './pricing.service';

@ApiTags('Pricing & Routes')
@Controller('pricing')
export class PricingController {
  constructor(private readonly service: PricingService) {}

  @Get('routes')
  @ApiOperation({ summary: 'List active directional routes and fixed fares' })
  listRoutes(@Query() query: ListRoutesQueryDto) {
    return this.service.listPublicRoutes(query);
  }

  @Get('routes/:id')
  @ApiOperation({ summary: 'Get active route details by ID' })
  getRouteById(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getPublicRouteById(id);
  }

  @Post('validate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate pickup, destination, direction, and return Backend fixed fare' })
  validatePricing(@Body() dto: ValidateRoutePricingDto) {
    return this.service.validateRoutePricing(dto);
  }
}

@ApiTags('Admin Routes & Pricing')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/routes')
export class AdminRoutesController {
  constructor(private readonly service: PricingService) {}

  @Get()
  @Permissions('routes:read')
  @ApiOperation({ summary: 'List all routes (Admin)' })
  listAdminRoutes(@Query() query: ListRoutesQueryDto) {
    return this.service.listAdminRoutes(query);
  }

  @Post()
  @Permissions('routes:manage')
  @ApiOperation({ summary: 'Create directional route with fixed EGP fare (Admin)' })
  createRoute(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateRouteDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.service.createRoute(principal.userId, dto, req.correlationId);
  }

  @Patch(':id')
  @Permissions('routes:manage')
  @ApiOperation({ summary: 'Update route fare, geometry, or active status (Admin)' })
  updateRoute(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRouteDto,
    @Req() req: RequestWithCorrelation,
  ) {
    return this.service.updateRoute(principal.userId, id, dto, req.correlationId);
  }
}
