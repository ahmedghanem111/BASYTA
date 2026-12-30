import { Prisma, PrismaClient, UserRole, UserStatus } from '@prisma/client';
import { hashPasswordScrypt } from '../src/common/crypto/crypto.util';

export const REQUIRED_SUPER_ADMIN_PERMISSIONS = [
  'customers:read',
  'customers:manage',
  'captains:read',
  'captains:approve',
  'geography:read',
  'geography:manage',
  'routes:read',
  'routes:manage',
  'orders:read',
  'orders:manage',
  'audit:read',
  'settings:read',
  'settings:manage',
  'financial:overview:read',
  'financial:ledger:read',
  'financial:accounts:read',
  'financial:payments:read',
  'financial:payments:review',
  'financial:payments:confirm',
  'financial:settlements:read',
  'financial:settlements:review',
  'financial:settlements:approve',
  'financial:objections:read',
  'financial:objections:resolve',
  'financial:reversals:create',
  'financial:settings:read',
  'financial:settings:update',
  'financial:reports:read',
  'financial:customer_debts:read',
  'financial:captain_accounts:read',
] as const;

export type BootstrapErrorCode =
  | 'INVALID_EMAIL'
  | 'INVALID_PASSWORD'
  | 'SUPER_ADMIN_ROLE_MISSING'
  | 'SUPER_ADMIN_PERMISSIONS_MISSING'
  | 'SUPER_ADMIN_ALREADY_EXISTS'
  | 'EMAIL_ALREADY_IN_USE';

export class BootstrapError extends Error {
  constructor(
    public readonly code: BootstrapErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BootstrapError';
  }
}

export interface BootstrapSuperAdminInput {
  email: string;
  password: string;
}

export interface BootstrapSuperAdminResult {
  userId: string;
  email: string;
  roleCode: 'SUPER_ADMIN';
  status: UserStatus;
  permissionCount: number;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateBootstrapInput(input: BootstrapSuperAdminInput): {
  normalizedEmail: string;
  password: string;
} {
  const normalizedEmail = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!EMAIL_PATTERN.test(normalizedEmail)) {
    throw new BootstrapError('INVALID_EMAIL', 'A valid administrator email address is required.');
  }

  const password = typeof input.password === 'string' ? input.password : '';
  if (password.length < 8 || password.trim().length === 0) {
    throw new BootstrapError(
      'INVALID_PASSWORD',
      'Administrator password must be at least 8 characters and not blank.',
    );
  }

  return { normalizedEmail, password };
}

export async function bootstrapFirstSuperAdmin(
  prisma: Pick<PrismaClient, '$transaction'>,
  input: BootstrapSuperAdminInput,
): Promise<BootstrapSuperAdminResult> {
  const { normalizedEmail, password } = validateBootstrapInput(input);
  const passwordHash = await hashPasswordScrypt(password);

  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const superAdminRole = await tx.adminRole.findUnique({
      where: { code: 'SUPER_ADMIN' },
      include: {
        permissions: {
          include: { permission: true },
        },
      },
    });

    if (!superAdminRole) {
      throw new BootstrapError(
        'SUPER_ADMIN_ROLE_MISSING',
        'SUPER_ADMIN role not found. Seed RBAC roles and permissions before running bootstrap.',
      );
    }

    const assignedCodes = new Set(superAdminRole.permissions.map((rp) => rp.permission.code));
    const missingPermissions = REQUIRED_SUPER_ADMIN_PERMISSIONS.filter(
      (code) => !assignedCodes.has(code),
    );
    if (missingPermissions.length > 0) {
      throw new BootstrapError(
        'SUPER_ADMIN_PERMISSIONS_MISSING',
        `SUPER_ADMIN role is missing required permissions (${missingPermissions.length}).`,
      );
    }

    const existingSuperAdmin = await tx.user.findFirst({
      where: {
        role: UserRole.ADMIN,
        adminRoleId: superAdminRole.id,
      },
      select: { id: true },
    });

    if (existingSuperAdmin) {
      throw new BootstrapError(
        'SUPER_ADMIN_ALREADY_EXISTS',
        'A SUPER_ADMIN account already exists. Duplicate bootstrap is refused.',
      );
    }

    const existingEmailUser = await tx.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });

    if (existingEmailUser) {
      throw new BootstrapError(
        'EMAIL_ALREADY_IN_USE',
        'An account with this email already exists and will not be modified or promoted.',
      );
    }

    const createdUser = await tx.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
        adminRoleId: superAdminRole.id,
      },
      select: {
        id: true,
        email: true,
        status: true,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: createdUser.id,
        actorRole: 'ADMIN',
        action: 'ADMIN_BOOTSTRAP_SUPER_ADMIN',
        targetType: 'User',
        targetId: createdUser.id,
        afterJson: {
          email: normalizedEmail,
          roleCode: 'SUPER_ADMIN',
          status: createdUser.status,
          permissionCount: assignedCodes.size,
          result: 'SUCCESS',
        },
      },
    });

    return {
      userId: createdUser.id,
      email: normalizedEmail,
      roleCode: 'SUPER_ADMIN' as const,
      status: createdUser.status,
      permissionCount: assignedCodes.size,
    };
  });
}
