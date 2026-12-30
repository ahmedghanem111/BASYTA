import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { UserRole } from '@prisma/client';

export const ROLES_KEY = 'basyta_roles';
export const PERMISSIONS_KEY = 'basyta_permissions';
export const RATE_LIMIT_KEY = 'basyta_rate_limit';

export interface AuthenticatedPrincipal {
  userId: string;
  role: UserRole;
  permissions: string[];
}

export interface RateLimitOptions {
  max: number;
  windowMs: number;
  keyPrefix: string;
}

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
export const Permissions = (...permissions: string[]) => SetMetadata(PERMISSIONS_KEY, permissions);
export const RateLimit = (options: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, options);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal => {
    const request = ctx.switchToHttp().getRequest<{ user: AuthenticatedPrincipal }>();
    return request.user;
  },
);
