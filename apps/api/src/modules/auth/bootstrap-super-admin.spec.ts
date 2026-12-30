import { UserRole, UserStatus } from '@prisma/client';
import {
  BootstrapError,
  REQUIRED_SUPER_ADMIN_PERMISSIONS,
  bootstrapFirstSuperAdmin,
} from '../../../prisma/bootstrap-super-admin.lib';
import { verifyPasswordScrypt } from '../../common/crypto/crypto.util';

interface MockUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  status: UserStatus;
  adminRoleId: string | null;
}

interface MockAuditRecord {
  actorUserId: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  afterJson: Record<string, unknown>;
}

function createTransactionalMockPrisma(options?: {
  hasSuperAdminRole?: boolean;
  permissionCodes?: readonly string[];
  initialUsers?: MockUserRecord[];
  failAuditInsert?: boolean;
}) {
  const superAdminRoleId = 'role-super-admin-uuid';
  const hasRole = options?.hasSuperAdminRole ?? true;
  const permissionCodes = options?.permissionCodes ?? REQUIRED_SUPER_ADMIN_PERMISSIONS;
  let users: MockUserRecord[] = [...(options?.initialUsers ?? [])];
  let auditLogs: MockAuditRecord[] = [];
  let seq = 1;

  const prisma = {
    getUsers: () => users,
    getAuditLogs: () => auditLogs,
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const stagedUsers = users.map((u) => ({ ...u }));
      const stagedAudits = auditLogs.map((a) => ({ ...a }));

      const tx = {
        adminRole: {
          async findUnique({ where }: { where: { code: string } }) {
            if (!hasRole || where.code !== 'SUPER_ADMIN') return null;
            return {
              id: superAdminRoleId,
              code: 'SUPER_ADMIN',
              permissions: permissionCodes.map((code) => ({
                permission: { code },
              })),
            };
          },
        },
        user: {
          async findFirst({ where }: { where: { role?: UserRole; adminRoleId?: string } }) {
            return (
              stagedUsers.find(
                (u) =>
                  (where.role === undefined || u.role === where.role) &&
                  (where.adminRoleId === undefined || u.adminRoleId === where.adminRoleId),
              ) ?? null
            );
          },
          async findUnique({ where }: { where: { email?: string } }) {
            return stagedUsers.find((u) => u.email === where.email) ?? null;
          },
          async create({ data }: { data: Omit<MockUserRecord, 'id'> }) {
            const created: MockUserRecord = { id: `user-${seq++}`, ...data };
            stagedUsers.push(created);
            return created;
          },
        },
        auditLog: {
          async create({ data }: { data: MockAuditRecord }) {
            if (options?.failAuditInsert) {
              throw new Error('SIMULATED_AUDIT_FAILURE');
            }
            stagedAudits.push(data);
            return data;
          },
        },
      };

      const result = await fn(tx);
      users = stagedUsers;
      auditLogs = stagedAudits;
      return result;
    },
  };

  return prisma;
}

describe('Admin Bootstrap 1.0 (bootstrapFirstSuperAdmin)', () => {
  const samplePassword = 'OwnerSecret#2026';

  it('1-3 & 9. creates first SUPER_ADMIN, assigns role, uses compatible scrypt hash, and omits secrets from logs', async () => {
    const prisma = createTransactionalMockPrisma();
    const result = await bootstrapFirstSuperAdmin(prisma as never, {
      email: '  Owner@Basyta.Example ',
      password: samplePassword,
    });

    expect(result).toEqual({
      userId: 'user-1',
      email: 'owner@basyta.example',
      roleCode: 'SUPER_ADMIN',
      status: UserStatus.ACTIVE,
      permissionCount: REQUIRED_SUPER_ADMIN_PERMISSIONS.length,
    });

    const users = prisma.getUsers();
    expect(users).toHaveLength(1);
    expect(users[0].role).toBe(UserRole.ADMIN);
    expect(users[0].status).toBe(UserStatus.ACTIVE);
    expect(users[0].adminRoleId).toBe('role-super-admin-uuid');
    await expect(verifyPasswordScrypt(samplePassword, users[0].passwordHash)).resolves.toBe(true);

    const audits = prisma.getAuditLogs();
    expect(audits).toHaveLength(1);
    expect(audits[0].action).toBe('ADMIN_BOOTSTRAP_SUPER_ADMIN');
    const serializedAudit = JSON.stringify(audits[0]);
    expect(serializedAudit).not.toContain(samplePassword);
    expect(serializedAudit).not.toContain(users[0].passwordHash);
  });

  it('4 & 10. rejects duplicate bootstrap and preserves the existing SUPER_ADMIN on repeat runs', async () => {
    const prisma = createTransactionalMockPrisma();
    const first = await bootstrapFirstSuperAdmin(prisma as never, {
      email: 'first@basyta.example',
      password: samplePassword,
    });
    const firstHash = prisma.getUsers()[0].passwordHash;

    await expect(
      bootstrapFirstSuperAdmin(prisma as never, {
        email: 'second@basyta.example',
        password: 'AnotherSecret#2026',
      }),
    ).rejects.toMatchObject({ code: 'SUPER_ADMIN_ALREADY_EXISTS' });

    expect(prisma.getUsers()).toHaveLength(1);
    expect(prisma.getUsers()[0].id).toBe(first.userId);
    expect(prisma.getUsers()[0].passwordHash).toBe(firstHash);
  });

  it('5. rejects when SUPER_ADMIN role is missing', async () => {
    const prisma = createTransactionalMockPrisma({ hasSuperAdminRole: false });

    await expect(
      bootstrapFirstSuperAdmin(prisma as never, {
        email: 'owner@basyta.example',
        password: samplePassword,
      }),
    ).rejects.toMatchObject({ code: 'SUPER_ADMIN_ROLE_MISSING' });
    expect(prisma.getUsers()).toHaveLength(0);
  });

  it('6. rejects when SUPER_ADMIN role is missing required seeded permissions', async () => {
    const prisma = createTransactionalMockPrisma({
      permissionCodes: ['customers:read', 'captains:read'],
    });

    await expect(
      bootstrapFirstSuperAdmin(prisma as never, {
        email: 'owner@basyta.example',
        password: samplePassword,
      }),
    ).rejects.toMatchObject({ code: 'SUPER_ADMIN_PERMISSIONS_MISSING' });
    expect(prisma.getUsers()).toHaveLength(0);
  });

  it('7. rolls back user creation if transaction fails at audit step', async () => {
    const prisma = createTransactionalMockPrisma({ failAuditInsert: true });

    await expect(
      bootstrapFirstSuperAdmin(prisma as never, {
        email: 'owner@basyta.example',
        password: samplePassword,
      }),
    ).rejects.toThrow('SIMULATED_AUDIT_FAILURE');

    expect(prisma.getUsers()).toHaveLength(0);
    expect(prisma.getAuditLogs()).toHaveLength(0);
  });

  it('8. refuses to silently promote or overwrite an existing non-SUPER_ADMIN user with same email', async () => {
    const existingAdmin: MockUserRecord = {
      id: 'existing-ops-1',
      email: 'ops@basyta.example',
      passwordHash: 'existing:hash',
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
      adminRoleId: 'role-operations-manager',
    };
    const prisma = createTransactionalMockPrisma({ initialUsers: [existingAdmin] });

    await expect(
      bootstrapFirstSuperAdmin(prisma as never, {
        email: 'ops@basyta.example',
        password: samplePassword,
      }),
    ).rejects.toMatchObject({ code: 'EMAIL_ALREADY_IN_USE' });

    expect(prisma.getUsers()).toHaveLength(1);
    expect(prisma.getUsers()[0]).toEqual(existingAdmin);
  });

  it('validates email and password policy without leaking password in error messages', async () => {
    const prisma = createTransactionalMockPrisma();
    try {
      await bootstrapFirstSuperAdmin(prisma as never, {
        email: 'owner@basyta.example',
        password: 'short',
      });
      throw new Error('Expected BootstrapError');
    } catch (err) {
      expect(err).toBeInstanceOf(BootstrapError);
      expect((err as BootstrapError).code).toBe('INVALID_PASSWORD');
      expect((err as Error).message).not.toContain('short');
    }
  });
});
