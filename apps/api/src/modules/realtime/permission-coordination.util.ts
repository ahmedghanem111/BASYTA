import { Prisma } from '@prisma/client';

export const ADMIN_LOCATION_PERMISSION_LOCK_KEY = 'basyta.admin_location_permission_coordination';
export const DEFAULT_COORDINATION_LOCK_TIMEOUT_MS = 2000;

export class PermissionCoordinationException extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Acquires the transaction-scoped SHARED advisory lock for admin location permission checks.
 * Mutators (admin_role_permissions, users, admin_roles, admin_permissions) acquire the
 * corresponding EXCLUSIVE lock via PostgreSQL BEFORE triggers.
 * Fails closed via PostgreSQL lock_timeout if coordination cannot be acquired.
 */
export async function acquireAdminLocationPermissionSharedLock(
  tx: Prisma.TransactionClient,
  lockTimeoutMs: number = DEFAULT_COORDINATION_PERMISSION_MS_CLAMP(DEFAULT_COORDINATION_LOCK_TIMEOUT_MS),
): Promise<void> {
  const safeMs = DEFAULT_COORDINATION_PERMISSION_MS_CLAMP(lockTimeoutMs);
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${safeMs}ms'`);
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock_shared(hashtext(${ADMIN_LOCATION_PERMISSION_LOCK_KEY}), 1)
  `;
}

function DEFAULT_COORDINATION_PERMISSION_MS_CLAMP(ms: number): number {
  if (!Number.isFinite(ms)) return DEFAULT_COORDINATION_LOCK_TIMEOUT_MS;
  return Math.max(10, Math.min(10_000, Math.floor(ms)));
}
