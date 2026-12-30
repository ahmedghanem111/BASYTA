import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { UserRole, UserStatus } from '@prisma/client';
import { Request } from 'express';
import { verifyJwtHs256 } from '../crypto/crypto.util';
import { AuthenticatedPrincipal, PERMISSIONS_KEY, ROLES_KEY } from '../decorators/auth.decorators';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedPrincipal }>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', messageKey: 'common.errorGeneric' });
    }

    const token = authHeader.slice(7).trim();
    const secret = this.configService.getOrThrow<string>('JWT_ACCESS_SECRET');
    const payload = verifyJwtHs256(token, secret);
    if (!payload) {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', messageKey: 'common.errorGeneric' });
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        adminRole: {
          include: {
            permissions: {
              include: { permission: true },
            },
          },
        },
      },
    });

    if (!user || user.status === UserStatus.SUSPENDED) {
      throw new UnauthorizedException({ code: 'ACCOUNT_SUSPENDED_OR_MISSING', messageKey: 'common.errorGeneric' });
    }

    const permissions =
      user.role === UserRole.ADMIN && user.adminRole
        ? user.adminRole.permissions.map((rp) => rp.permission.code)
        : [];

    req.user = {
      userId: user.id,
      role: user.role,
      permissions,
    };

    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const req = context.switchToHttp().getRequest<{ user?: AuthenticatedPrincipal }>();
    if (!req.user || !requiredRoles.includes(req.user.role)) {
      throw new ForbiddenException({ code: 'FORBIDDEN_ROLE', messageKey: 'common.errorGeneric' });
    }
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<string[] | undefined>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredPermissions || requiredPermissions.length === 0) return true;

    const req = context.switchToHttp().getRequest<{ user?: AuthenticatedPrincipal }>();
    if (!req.user) {
      throw new ForbiddenException({ code: 'FORBIDDEN', messageKey: 'common.errorGeneric' });
    }
    const hasAll = requiredPermissions.every((perm) => req.user?.permissions.includes(perm));
    if (!hasAll) {
      throw new ForbiddenException({ code: 'FORBIDDEN_PERMISSION', messageKey: 'common.errorGeneric' });
    }
    return true;
  }
}
