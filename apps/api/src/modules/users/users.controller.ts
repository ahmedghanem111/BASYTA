import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { AuthenticatedPrincipal, CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { JwtAuthGuard, RolesGuard } from '../../common/guards/auth.guards';
import { UpdateCustomerProfileDto, UpdateUserMeDto } from './dto/users.dto';
import { UsersService } from './users.service';

@ApiTags('Users & Customers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('users/me')
  @ApiOperation({ summary: 'Get authenticated user base account' })
  getMe(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.usersService.getMe(principal.userId);
  }

  @Patch('users/me')
  @ApiOperation({ summary: 'Update allowed user preferences (preferredLang)' })
  updateMe(@CurrentUser() principal: AuthenticatedPrincipal, @Body() dto: UpdateUserMeDto) {
    return this.usersService.updateMe(principal.userId, dto);
  }

  @Get('customers/me')
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'Get authenticated Customer profile and due balance status' })
  getMyCustomerProfile(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.usersService.getMyCustomerProfile(principal.userId);
  }

  @Patch('customers/me')
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'Update authenticated Customer profile' })
  updateMyCustomerProfile(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: UpdateCustomerProfileDto,
  ) {
    return this.usersService.updateMyCustomerProfile(principal.userId, dto);
  }
}
