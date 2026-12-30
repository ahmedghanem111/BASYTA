import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const PERMISSIONS = [
  { code: 'customers:read', description: 'View customer accounts and profiles' },
  { code: 'customers:manage', description: 'Suspend or activate customer accounts' },
  { code: 'captains:read', description: 'View captain profiles and documents' },
  { code: 'captains:approve', description: 'Approve, reject, or suspend captains' },
  { code: 'geography:read', description: 'View service areas, zones, and destination points' },
  { code: 'geography:manage', description: 'Create, edit, and toggle service areas, zones, and points' },
  { code: 'routes:read', description: 'View directional routes and fixed pricing' },
  { code: 'routes:manage', description: 'Create, edit, and toggle routes and fixed pricing' },
  { code: 'orders:read', description: 'View ride and delivery orders, status history, and dispatch offers' },
  { code: 'orders:manage', description: 'Perform administrative order cancellations and reviews' },
  { code: 'audit:read', description: 'View append-only audit logs' },
  { code: 'settings:read', description: 'View platform settings' },
  { code: 'settings:manage', description: 'Update platform settings' },
  { code: 'financial:overview:read', description: 'View financial overview metrics' },
  { code: 'financial:ledger:read', description: 'View double-entry financial ledger and journal lines' },
  { code: 'financial:accounts:read', description: 'View chart of accounts' },
  { code: 'financial:payments:read', description: 'View captain payments and allocations' },
  { code: 'financial:payments:review', description: 'Review captain payment submissions' },
  { code: 'financial:payments:confirm', description: 'Confirm or reject captain payments and record cash handovers' },
  { code: 'financial:settlements:read', description: 'View weekly captain settlements' },
  { code: 'financial:settlements:review', description: 'Generate and review weekly settlements' },
  { code: 'financial:settlements:approve', description: 'Approve and close weekly settlements' },
  { code: 'financial:objections:read', description: 'View settlement objections' },
  { code: 'financial:objections:resolve', description: 'Accept or reject settlement objections' },
  { code: 'financial:reversals:create', description: 'Create linked financial reversal entries' },
  { code: 'financial:settings:read', description: 'View financial settings' },
  { code: 'financial:settings:update', description: 'Update financial settings' },
  { code: 'financial:reports:read', description: 'View financial reports' },
  { code: 'financial:customer_debts:read', description: 'View customer debt balances and collections' },
  { code: 'financial:captain_accounts:read', description: 'View captain financial accounts and wallets' },
] as const;

const ROLES = [
  {
    code: 'SUPER_ADMIN',
    nameAr: 'مدير عام',
    nameEn: 'Super Admin',
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    code: 'OPERATIONS_MANAGER',
    nameAr: 'مدير التشغيل',
    nameEn: 'Operations Manager',
    permissions: [
      'customers:read',
      'captains:read',
      'captains:approve',
      'geography:read',
      'geography:manage',
      'routes:read',
      'routes:manage',
      'orders:read',
      'orders:manage',
      'settings:read',
    ],
  },
  {
    code: 'FINANCE_MANAGER',
    nameAr: 'مدير مالي',
    nameEn: 'Finance Manager',
    permissions: [
      'customers:read',
      'captains:read',
      'orders:read',
      'audit:read',
      'settings:read',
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
    ],
  },
  {
    code: 'SUPPORT_AGENT',
    nameAr: 'دعم فني',
    nameEn: 'Support Agent',
    permissions: ['customers:read', 'captains:read', 'geography:read', 'routes:read', 'orders:read'],
  },
] as const;

const DEFAULT_SETTINGS = [
  {
    key: 'ride_commission_rate',
    valueJson: { ratePercent: 10 },
    description: 'Platform commission percentage on completed ride fare only (Section 5.1)',
  },
  {
    key: 'delivery_commission_rate',
    valueJson: { ratePercent: 10 },
    description: 'Platform commission percentage on completed delivery fare only (OD-017)',
  },
  {
    key: 'captain_debt_threshold',
    valueJson: { amount: null, currency: 'EGP', configured: false },
    description: 'Admin-configurable captain debt threshold before temporary order acceptance block (Section 5.6)',
  },
  {
    key: 'cancellation_fee_split_moving',
    valueJson: { captainPercent: 70, platformPercent: 30 },
    description: 'Cancellation fee split when customer cancels after captain started moving (Section 5.3)',
  },
  {
    key: 'cancellation_fee_split_default',
    valueJson: { captainPercent: 50, platformPercent: 50 },
    description: 'General default split for other chargeable cancellations (Section 5.3)',
  },
  {
    key: 'cancellation_fee',
    valueJson: { amount: 10, currency: 'EGP' },
    description: 'Fixed cancellation fee when cancelling after Captain starts moving (OD-002)',
  },
  {
    key: 'max_customer_due_limit',
    valueJson: { amount: 100, currency: 'EGP' },
    description: 'Maximum unpaid cancellation due balance before blocking new cash orders (OD-002)',
  },
  {
    key: 'gps_retention_days',
    valueJson: { days: 90 },
    description: 'Exact GPS track retention period in days (OD-013)',
  },
  {
    key: 'gps_sampling_config',
    valueJson: { movingSeconds: 10, stationarySeconds: 30, maxAccuracyMeters: 75 },
    description: 'Adaptive GPS update intervals and accuracy threshold (OD-022)',
  },
] as const;

async function main(): Promise<void> {
  for (const perm of PERMISSIONS) {
    await prisma.adminPermission.upsert({
      where: { code: perm.code },
      update: { description: perm.description },
      create: { code: perm.code, description: perm.description },
    });
  }

  for (const roleDef of ROLES) {
    const role = await prisma.adminRole.upsert({
      where: { code: roleDef.code },
      update: { nameAr: roleDef.nameAr, nameEn: roleDef.nameEn },
      create: { code: roleDef.code, nameAr: roleDef.nameAr, nameEn: roleDef.nameEn },
    });

    for (const permCode of roleDef.permissions) {
      const perm = await prisma.adminPermission.findUnique({ where: { code: permCode } });
      if (perm) {
        await prisma.adminRolePermission.upsert({
          where: {
            roleId_permissionId: { roleId: role.id, permissionId: perm.id },
          },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
    }
  }

  for (const setting of DEFAULT_SETTINGS) {
    await prisma.platformSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: {
        key: setting.key,
        valueJson: setting.valueJson,
        description: setting.description,
      },
    });
  }

  const CHART_OF_ACCOUNTS = [
    { code: '1010', nameAr: 'النقدية بالصندوق', nameEn: 'Cash on Hand', accountType: 'ASSET', normalBalance: 'DEBIT' },
    { code: '1020', nameAr: 'الحساب البنكي للمنصة', nameEn: 'Bank Asset', accountType: 'ASSET', normalBalance: 'DEBIT' },
    { code: '1030', nameAr: 'المحفظة الإلكترونية للمنصة', nameEn: 'E-Wallet Asset', accountType: 'ASSET', normalBalance: 'DEBIT' },
    { code: '1100', nameAr: 'مديونية العملاء', nameEn: 'Customer Receivables', accountType: 'ASSET', normalBalance: 'DEBIT' },
    { code: '1200', nameAr: 'مستحقات المنصة لدى الكباتن', nameEn: 'Captain Receivables', accountType: 'ASSET', normalBalance: 'DEBIT' },
    { code: '1300', nameAr: 'تسوية النقدية المحصلة بواسطة الكابتن', nameEn: 'Cash Clearing', accountType: 'ASSET', normalBalance: 'DEBIT' },
    { code: '1310', nameAr: 'تسوية التحويلات البنكية', nameEn: 'Bank Clearing', accountType: 'ASSET', normalBalance: 'DEBIT' },
    { code: '1320', nameAr: 'تسوية المحافظ الإلكترونية', nameEn: 'E-Wallet Clearing', accountType: 'ASSET', normalBalance: 'DEBIT' },
    { code: '2100', nameAr: 'مستحقات الكباتن المحتفظ بها لدى المنصة', nameEn: 'Captain Payables Held by Platform', accountType: 'LIABILITY', normalBalance: 'CREDIT' },
    { code: '2200', nameAr: 'حساب مراقبة الاستحقاق الاقتصادي للكباتن', nameEn: 'Captain Economic Entitlements Control', accountType: 'LIABILITY', normalBalance: 'CREDIT' },
    { code: '4100', nameAr: 'إيرادات عمولات المنصة', nameEn: 'Platform Commission Revenue', accountType: 'REVENUE', normalBalance: 'CREDIT' },
    { code: '4200', nameAr: 'إيرادات رسوم الإلغاء', nameEn: 'Platform Cancellation Revenue', accountType: 'REVENUE', normalBalance: 'CREDIT' },
    { code: '5100', nameAr: 'حساب التسويات والفروقات المالية', nameEn: 'Financial Adjustments Control', accountType: 'EXPENSE', normalBalance: 'DEBIT' },
  ] as const;

  for (const acc of CHART_OF_ACCOUNTS) {
    await prisma.chartOfAccount.upsert({
      where: { code: acc.code },
      update: { nameAr: acc.nameAr, nameEn: acc.nameEn },
      create: {
        code: acc.code,
        nameAr: acc.nameAr,
        nameEn: acc.nameEn,
        accountType: acc.accountType,
        normalBalance: acc.normalBalance,
        isSystem: true,
        isActive: true,
      },
    });
  }

  console.log('[BASYTA Seed] System RBAC roles, permissions, chart of accounts, and baseline settings seeded.');
}

main()
  .catch((err) => {
    console.error('[BASYTA Seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
