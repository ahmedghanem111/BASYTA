import {
  CaptainApplicationStatus,
  CaptainApprovalStatus,
  CaptainAvailability,
  CaptainDocType,
  DocVerificationStatus,
  OrderType,
  Prisma,
  PrismaClient,
  SupportedLang,
  UserRole,
  UserStatus,
  VehicleType,
} from '@prisma/client';
import { normalizeEgyptianMobilePhone } from '@basyta/shared-types';
import { existsSync, readFileSync } from 'node:fs';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

interface UserSeed {
  id: string;
  phone: string;
  email: string;
  fullName: string;
  role: UserRole;
  nationalId?: string;
  vehicleType?: VehicleType;
}

interface CaptainApplicationSeed {
  id: string;
  fullName: string;
  nationalId: string;
  vehicleType: VehicleType;
  status: CaptainApplicationStatus;
  rejectionReason: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
  reviewedByUserId: string | null;
}

type SeedKind =
  | 'customers'
  | 'captains'
  | 'captainApplicants'
  | 'captainDocuments'
  | 'applications'
  | 'applicationDocuments'
  | 'serviceAreas'
  | 'serviceZones'
  | 'servicePoints'
  | 'routes';

type Outcome = 'inserted' | 'skipped';
type SeedCount = { inserted: number; skipped: number; updated: number };

let prisma!: PrismaClient;
const dayMs = 24 * 60 * 60 * 1000;
const fixtureImage = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8ioAAAAASUVORK5CYII=',
  'base64',
);
const imageSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const storageRoot = resolve(process.cwd(), 'var', 'private-captain-applications');
const problems: string[] = [];
const counts: Record<SeedKind, SeedCount> = {
  customers: { inserted: 0, skipped: 0, updated: 0 },
  captains: { inserted: 0, skipped: 0, updated: 0 },
  captainApplicants: { inserted: 0, skipped: 0, updated: 0 },
  captainDocuments: { inserted: 0, skipped: 0, updated: 0 },
  applications: { inserted: 0, skipped: 0, updated: 0 },
  applicationDocuments: { inserted: 0, skipped: 0, updated: 0 },
  serviceAreas: { inserted: 0, skipped: 0, updated: 0 },
  serviceZones: { inserted: 0, skipped: 0, updated: 0 },
  servicePoints: { inserted: 0, skipped: 0, updated: 0 },
  routes: { inserted: 0, skipped: 0, updated: 0 },
};

const makeId = (prefix: string, index: number) =>
  `${prefix}-0000-4000-8000-${String(index).padStart(12, '0')}`;
const makePhone = (prefix: '010' | '011' | '012', suffix: number) =>
  `+20${`${prefix}${String(suffix).padStart(8, '0')}`.slice(1)}`;
const makeNationalId = (index: number) => `299999000000${String(index).padStart(2, '0')}`;
const makeDate = (daysAgo: number, extraMinutes = 0) =>
  new Date(Date.now() - daysAgo * dayMs + extraMinutes * 60_000);
const outcome = (kind: SeedKind, result: Outcome) => {
  counts[kind][result] += 1;
};
const recordUpdate = (kind: SeedKind) => {
  counts[kind].updated += 1;
};

const customers: UserSeed[] = Array.from({ length: 10 }, (_, index) => {
  const number = index + 1;
  return {
    id: makeId('a1000000', number),
    phone: makePhone('010', 101 + index),
    email: `seed-customer-${String(number).padStart(2, '0')}@seed.basyta.invalid`,
    fullName: `[TEST] عميل تجريبي ${String(number).padStart(2, '0')} - أحمد سامي`,
    role: UserRole.CUSTOMER,
  };
});

const captains: UserSeed[] = Array.from({ length: 5 }, (_, index) => {
  const number = index + 1;
  return {
    id: makeId('b1000000', number),
    phone: makePhone('011', 201 + index),
    email: `seed-captain-${String(number).padStart(2, '0')}@seed.basyta.invalid`,
    fullName: `[TEST] كابتن تجريبي ${String(number).padStart(2, '0')} - كريم محمود`,
    role: UserRole.CAPTAIN,
    nationalId: makeNationalId(number),
    vehicleType: number % 2 === 0 ? VehicleType.TRICYCLE : VehicleType.MOTORCYCLE,
  };
});

const applicants: UserSeed[] = [
  {
    id: makeId('c1000000', 1),
    phone: makePhone('012', 301),
    email: 'seed-applicant-pending@seed.basyta.invalid',
    fullName: '[TEST] متقدم تجريبي قيد المراجعة',
    role: UserRole.CAPTAIN,
    nationalId: makeNationalId(6),
    vehicleType: VehicleType.MOTORCYCLE,
  },
  {
    id: makeId('c1000000', 2),
    phone: makePhone('012', 302),
    email: 'seed-applicant-rejected@seed.basyta.invalid',
    fullName: '[TEST] متقدم تجريبي مرفوض',
    role: UserRole.CAPTAIN,
    nationalId: makeNationalId(7),
    vehicleType: VehicleType.TRICYCLE,
  },
];

const areaId = makeId('d1000000', 1);
const zoneId = makeId('d2000000', 1);
const originPointId = makeId('d3000000', 1);
const points = Array.from({ length: 6 }, (_, index) => ({
  id: makeId('d3000000', index + 2),
  nameAr: `[TEST] نقطة وجهة ${index + 1}`,
  nameEn: `[TEST] Test Destination ${index + 1}`,
  lat: 30.7865 + (index + 1) * 0.001,
  lng: 31.0004 + (index + 1) * 0.001,
}));
const origin = {
  id: originPointId,
  nameAr: '[TEST] نقطة بداية تجريبية',
  nameEn: '[TEST] Test Origin',
  lat: 30.7865,
  lng: 31.0004,
};
const routes = points.map((point, index) => ({
  id: makeId('d4000000', index + 1),
  destinationPointId: point.id,
  serviceType: index < 3 ? OrderType.RIDE : OrderType.DELIVERY,
  fareAmount: index < 3 ? 22.5 + index * 4 : 18 + (index - 3) * 3.5,
  descriptionAr: index < 3 ? '[TEST] مسار مشوار تجريبي' : '[TEST] مسار توصيل تجريبي',
  descriptionEn: index < 3 ? '[TEST] Sample ride route' : '[TEST] Sample delivery route',
  destination: point,
}));

const requiredApplicationDocuments = [
  CaptainDocType.NATIONAL_ID_FRONT,
  CaptainDocType.NATIONAL_ID_BACK,
  CaptainDocType.PERSONAL_PHOTO,
] as const;

function loadWorkspaceEnvironment(): void {
  const workspaceEnv = resolve(__dirname, '../../..', '.env');
  if (!existsSync(workspaceEnv)) return;

  const content = readFileSync(workspaceEnv, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const entry = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!entry || process.env[entry[1]]) continue;
    const value = entry[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    process.env[entry[1]] = value;
  }
}

function assertSafeTarget(): void {
  if (process.env.BASYTA_ALLOW_DEVELOPMENT_SEED !== 'true') {
    throw new Error('Set BASYTA_ALLOW_DEVELOPMENT_SEED=true for this one seed command.');
  }

  if (!['development', 'test'].includes(process.env.NODE_ENV ?? '')) {
    throw new Error('Development seed is permitted only when NODE_ENV is development or test.');
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required.');

  let target: URL;
  try {
    target = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL URL.');
  }

  const host = target.hostname.toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('Development seed refuses non-local database hosts.');
  }

  const databaseName = decodeURIComponent(target.pathname.replace(/^\/+/, ''));
  if (!/(?:^|[_-])(dev|development|test|testing)(?:$|[_-])/i.test(databaseName)) {
    throw new Error('Database name must clearly identify a development or test database.');
  }
}

function matchesUser(
  user: { id: string; phone: string | null; email: string | null; role: UserRole },
  seed: UserSeed,
) {
  return (
    user.id === seed.id &&
    user.phone === seed.phone &&
    user.email === seed.email &&
    user.role === seed.role
  );
}

async function getSeedUserState(seed: UserSeed): Promise<'absent' | 'owned' | 'conflict'> {
  const [byId, byPhone, byEmail] = await Promise.all([
    prisma.user.findUnique({
      where: { id: seed.id },
      select: { id: true, phone: true, email: true, role: true },
    }),
    prisma.user.findUnique({
      where: { phone: seed.phone },
      select: { id: true, phone: true, email: true, role: true },
    }),
    prisma.user.findUnique({
      where: { email: seed.email },
      select: { id: true, phone: true, email: true, role: true },
    }),
  ]);
  const matches = [byId, byPhone, byEmail].filter((user) => user !== null);
  if (matches.length === 0) return 'absent';
  return matches.every((user) => matchesUser(user, seed)) ? 'owned' : 'conflict';
}

function noteConflict(kind: SeedKind, message: string): void {
  outcome(kind, 'skipped');
  problems.push(message);
}

async function ensureCustomers(): Promise<void> {
  for (const customer of customers) {
    const state = await getSeedUserState(customer);
    if (state === 'owned') {
      const profile = await prisma.customerProfile.findUnique({
        where: { userId: customer.id },
        select: { fullName: true },
      });
      if (profile?.fullName !== customer.fullName) {
        noteConflict('customers', 'A tagged test customer is missing its expected profile.');
      } else {
        outcome('customers', 'skipped');
      }
      continue;
    }
    if (state === 'conflict') {
      noteConflict(
        'customers',
        'A customer fixture ID, phone, or email is already owned by another record.',
      );
      continue;
    }

    const createdAt = makeDate(35 - customers.indexOf(customer));
    await prisma.user.create({
      data: {
        id: customer.id,
        phone: customer.phone,
        email: customer.email,
        role: customer.role,
        status: UserStatus.ACTIVE,
        preferredLang: SupportedLang.ar,
        createdAt,
        updatedAt: createdAt,
        customerProfile: {
          create: {
            fullName: customer.fullName,
            createdAt,
            updatedAt: createdAt,
          },
        },
      },
    });
    outcome('customers', 'inserted');
  }
}

function captainDocuments(captain: UserSeed) {
  return requiredApplicationDocuments.map((docType) => ({
    captainId: captain.id,
    docType,
    storageKey: `private/captain-docs/${captain.id}/seed-${docType.toLowerCase()}.png`,
    verificationStatus: DocVerificationStatus.APPROVED,
  }));
}

async function ensureCaptains(): Promise<void> {
  for (const captain of captains) {
    const state = await getSeedUserState(captain);
    const identity = await prisma.captainNationalIdentity.findUnique({
      where: { nationalId: captain.nationalId! },
      select: { userId: true, nationalId: true },
    });
    if (state === 'conflict' || (identity && identity.userId !== captain.id)) {
      noteConflict(
        'captains',
        'A captain fixture ID, phone, email, or National ID is already in use.',
      );
      continue;
    }

    const [profile, documents, ownedIdentity] = await Promise.all([
      prisma.captainProfile.findUnique({
        where: { userId: captain.id },
        select: { fullName: true, approvalStatus: true, nationalIdentityUserId: true },
      }),
      prisma.captainDocument.findMany({
        where: { captainId: captain.id },
        select: { docType: true, storageKey: true, verificationStatus: true },
      }),
      prisma.captainNationalIdentity.findUnique({
        where: { userId: captain.id },
        select: { nationalId: true },
      }),
    ]);

    if (state === 'owned') {
      const documentsAreComplete = captainDocuments(captain).every((expected) =>
        documents.some(
          (existing) =>
            existing.docType === expected.docType &&
            existing.storageKey === expected.storageKey &&
            existing.verificationStatus === DocVerificationStatus.APPROVED,
        ),
      );
      if (
        !profile ||
        profile.fullName !== captain.fullName ||
        profile.approvalStatus !== CaptainApprovalStatus.APPROVED ||
        profile.nationalIdentityUserId !== captain.id ||
        ownedIdentity?.nationalId !== captain.nationalId ||
        !documentsAreComplete
      ) {
        noteConflict(
          'captains',
          'A tagged test captain has incomplete or changed related records.',
        );
      } else {
        outcome('captains', 'skipped');
        for (const _document of requiredApplicationDocuments)
          outcome('captainDocuments', 'skipped');
      }
      continue;
    }

    const createdAt = makeDate(20 - captains.indexOf(captain));
    await prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id: captain.id,
          phone: captain.phone,
          email: captain.email,
          role: UserRole.CAPTAIN,
          status: UserStatus.ACTIVE,
          preferredLang: SupportedLang.ar,
          createdAt,
          updatedAt: createdAt,
        },
      });
      await tx.captainNationalIdentity.create({
        data: { userId: captain.id, nationalId: captain.nationalId! },
      });
      await tx.captainProfile.create({
        data: {
          userId: captain.id,
          fullName: captain.fullName,
          vehicleType: captain.vehicleType!,
          approvalStatus: CaptainApprovalStatus.APPROVED,
          availability: CaptainAvailability.UNAVAILABLE,
          nationalIdentityUserId: captain.id,
          createdAt,
          updatedAt: createdAt,
        },
      });
      await tx.captainDocument.createMany({
        data: captainDocuments(captain).map((document) => ({
          ...document,
          createdAt,
          updatedAt: createdAt,
        })),
      });
    });
    outcome('captains', 'inserted');
    for (const _document of requiredApplicationDocuments) outcome('captainDocuments', 'inserted');
  }
}

async function ensureApplicants(): Promise<void> {
  for (const applicant of applicants) {
    const state = await getSeedUserState(applicant);
    const identity = await prisma.captainNationalIdentity.findUnique({
      where: { nationalId: applicant.nationalId! },
      select: { userId: true },
    });
    if (state === 'conflict' || (identity && identity.userId !== applicant.id)) {
      noteConflict(
        'captainApplicants',
        'An applicant fixture ID, phone, email, or National ID is already in use.',
      );
      continue;
    }

    const [existingIdentity, existingProfile] = await Promise.all([
      prisma.captainNationalIdentity.findUnique({
        where: { userId: applicant.id },
        select: { nationalId: true },
      }),
      prisma.captainProfile.findUnique({
        where: { userId: applicant.id },
        select: { userId: true },
      }),
    ]);
    if (state === 'owned') {
      if (existingIdentity?.nationalId !== applicant.nationalId || existingProfile) {
        noteConflict(
          'captainApplicants',
          'A tagged test applicant has an inconsistent identity or captain profile.',
        );
      } else {
        outcome('captainApplicants', 'skipped');
      }
      continue;
    }

    const createdAt = makeDate(2 + applicants.indexOf(applicant));
    await prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id: applicant.id,
          phone: applicant.phone,
          email: applicant.email,
          role: UserRole.CAPTAIN,
          status: UserStatus.ACTIVE,
          preferredLang: SupportedLang.ar,
          createdAt,
          updatedAt: createdAt,
        },
      });
      await tx.captainNationalIdentity.create({
        data: { userId: applicant.id, nationalId: applicant.nationalId! },
      });
    });
    outcome('captainApplicants', 'inserted');
  }
}

function buildApplications(): CaptainApplicationSeed[] {
  const approvedCaptain = captains[0]!;
  const pendingApplicant = applicants[0]!;
  const rejectedApplicant = applicants[1]!;
  return [
    {
      id: approvedCaptain.id,
      fullName: approvedCaptain.fullName,
      nationalId: approvedCaptain.nationalId!,
      vehicleType: approvedCaptain.vehicleType!,
      status: CaptainApplicationStatus.APPROVED,
      rejectionReason: null,
      createdAt: makeDate(19),
      reviewedAt: makeDate(18),
      reviewedByUserId: null,
    },
    {
      id: pendingApplicant.id,
      fullName: pendingApplicant.fullName,
      nationalId: pendingApplicant.nationalId!,
      vehicleType: pendingApplicant.vehicleType!,
      status: CaptainApplicationStatus.PENDING,
      rejectionReason: null,
      createdAt: makeDate(1),
      reviewedAt: null,
      reviewedByUserId: null,
    },
    {
      id: rejectedApplicant.id,
      fullName: rejectedApplicant.fullName,
      nationalId: rejectedApplicant.nationalId!,
      vehicleType: rejectedApplicant.vehicleType!,
      status: CaptainApplicationStatus.REJECTED,
      rejectionReason: '[TEST] مستند تجريبي غير واضح؛ أعد رفع صورة أوضح.',
      createdAt: makeDate(5),
      reviewedAt: makeDate(4),
      reviewedByUserId: null,
    },
  ];
}

function applicationDocuments(applicationIndex: number, createdAt: Date) {
  return requiredApplicationDocuments.map((docType, documentIndex) => {
    const sequence = applicationIndex * 10 + documentIndex + 1;
    return {
      id: makeId('e2000000', sequence),
      docType,
      storageKey: `${makeId('e1000000', sequence)}.png`,
      mimeType: 'image/png',
      sizeBytes: fixtureImage.length,
      createdAt,
      updatedAt: createdAt,
    };
  });
}

async function ensureApplicationImages(
  documents: ReturnType<typeof applicationDocuments>,
): Promise<void> {
  await mkdir(storageRoot, { recursive: true, mode: 0o700 });
  for (const document of documents) {
    if (!/^[0-9a-f-]{36}\.png$/.test(document.storageKey)) {
      throw new Error('Generated private test image key failed its path safety check.');
    }
    const filePath = join(storageRoot, document.storageKey);
    try {
      await writeFile(filePath, fixtureImage, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) {
        throw error;
      }
      const metadata = await lstat(filePath);
      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        throw new Error('A test image fixture path exists but is not a regular file.');
      }
      const existing = await readFile(filePath);
      if (!existing.subarray(0, imageSignature.length).equals(imageSignature)) {
        throw new Error('A test image fixture file exists with unexpected contents.');
      }
    }
  }
}

async function ensureApplications(applicationSeeds: CaptainApplicationSeed[]): Promise<void> {
  for (let index = 0; index < applicationSeeds.length; index += 1) {
    const application = applicationSeeds[index]!;
    const ownerSeed = [...captains, ...applicants].find((user) => user.id === application.id);
    if (!ownerSeed || (await getSeedUserState(ownerSeed)) !== 'owned') {
      noteConflict('applications', 'An application owner is not an existing BASYTA test user.');
      continue;
    }
    const documents = applicationDocuments(index, application.createdAt);
    await ensureApplicationImages(documents);
    const identity = await prisma.captainNationalIdentity.findUnique({
      where: { userId: application.id },
      select: { nationalId: true },
    });
    if (identity?.nationalId !== application.nationalId) {
      noteConflict('applications', 'An application is missing its matching identity fixture.');
      continue;
    }

    const existing = await prisma.captainApplication.findUnique({
      where: { userId: application.id },
      select: {
        userId: true,
        fullName: true,
        vehicleType: true,
        status: true,
        rejectionReason: true,
        nationalIdentityUserId: true,
        reviewedByUserId: true,
        documents: { select: { id: true, docType: true, storageKey: true, mimeType: true } },
      },
    });
    if (existing) {
      const docsMatch = documents.every((expected) =>
        existing.documents.some(
          (actual) =>
            actual.id === expected.id &&
            actual.docType === expected.docType &&
            actual.storageKey === expected.storageKey &&
            actual.mimeType === expected.mimeType,
        ),
      );
      if (
        existing.fullName !== application.fullName ||
        existing.vehicleType !== application.vehicleType ||
        existing.status !== application.status ||
        existing.rejectionReason !== application.rejectionReason ||
        existing.nationalIdentityUserId !== application.id ||
        !docsMatch
      ) {
        noteConflict(
          'applications',
          'An existing application does not match its test fixture; it was not changed.',
        );
      } else {
        if (existing.reviewedByUserId !== null) {
          const clearedReviewer = await prisma.captainApplication.updateMany({
            where: {
              userId: application.id,
              fullName: application.fullName,
              nationalIdentityUserId: application.id,
              status: application.status,
              reviewedByUserId: existing.reviewedByUserId,
            },
            data: { reviewedByUserId: null },
          });
          if (clearedReviewer.count !== 1) {
            throw new Error('Could not safely clear a reviewer from a test-only application.');
          }
          recordUpdate('applications');
        } else {
          outcome('applications', 'skipped');
        }
        for (const _document of requiredApplicationDocuments) {
          outcome('applicationDocuments', 'skipped');
        }
      }
      continue;
    }

    await prisma.captainApplication.create({
      data: {
        userId: application.id,
        nationalIdentityUserId: application.id,
        fullName: application.fullName,
        vehicleType: application.vehicleType,
        status: application.status,
        rejectionReason: application.rejectionReason,
        reviewedByUserId: application.reviewedByUserId,
        reviewedAt: application.reviewedAt,
        createdAt: application.createdAt,
        updatedAt: application.reviewedAt ?? application.createdAt,
        documents: { create: documents },
      },
    });
    outcome('applications', 'inserted');
    for (const _document of requiredApplicationDocuments) {
      outcome('applicationDocuments', 'inserted');
    }
  }
}

const zoneBoundary = {
  type: 'Polygon',
  coordinates: [
    [
      [30.995, 30.78],
      [31.02, 30.78],
      [31.02, 30.8],
      [30.995, 30.8],
      [30.995, 30.78],
    ],
  ],
};

function assertFixtureMatch(matches: boolean, message: string): void {
  if (!matches) throw new Error(`${message} Existing data was left unchanged.`);
}

async function ensureGeography(): Promise<void> {
  const result = await prisma.$transaction(async (tx) => {
    const tally = {
      serviceAreas: { inserted: 0, skipped: 0 },
      serviceZones: { inserted: 0, skipped: 0 },
      servicePoints: { inserted: 0, skipped: 0 },
    };
    const areaCreatedAt = makeDate(40);
    const area = await tx.serviceArea.findUnique({
      where: { id: areaId },
      select: { id: true, nameAr: true, nameEn: true, centerLat: true, centerLng: true },
    });
    if (area) {
      assertFixtureMatch(
        area.nameEn === '[TEST] BASYTA Seed Area' &&
          Math.abs(Number(area.centerLat) - 30.7865) < 0.000001 &&
          Math.abs(Number(area.centerLng) - 31.0004) < 0.000001,
        'A service-area fixture ID is already occupied.',
      );
      tally.serviceAreas.skipped += 1;
    } else {
      await tx.serviceArea.create({
        data: {
          id: areaId,
          nameAr: '[TEST] منطقة بسيطة التجريبية',
          nameEn: '[TEST] BASYTA Seed Area',
          centerLat: 30.7865,
          centerLng: 31.0004,
          currency: 'EGP',
          isActive: true,
          createdAt: areaCreatedAt,
          updatedAt: areaCreatedAt,
        },
      });
      tally.serviceAreas.inserted += 1;
    }

    const zone = await tx.serviceZone.findUnique({
      where: { id: zoneId },
      select: { id: true, areaId: true, nameEn: true, isActive: true },
    });
    if (zone) {
      assertFixtureMatch(
        zone.areaId === areaId && zone.nameEn === '[TEST] Tanta Test Service Zone' && zone.isActive,
        'A service-zone fixture ID is already occupied.',
      );
      tally.serviceZones.skipped += 1;
    } else {
      const now = new Date();
      await tx.$executeRaw`
        INSERT INTO "service_zones"
          ("id", "area_id", "name_ar", "name_en", "boundary", "priority", "is_active", "created_at", "updated_at")
        VALUES (
          ${zoneId}::uuid,
          ${areaId}::uuid,
          '[TEST] نطاق طنطا التجريبي',
          '[TEST] Tanta Test Service Zone',
          ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(zoneBoundary)}), 4326),
          0,
          true,
          ${areaCreatedAt},
          ${now}
        )
      `;
      tally.serviceZones.inserted += 1;
    }

    const allPoints = [origin, ...points];
    for (let index = 0; index < allPoints.length; index += 1) {
      const point = allPoints[index]!;
      const existing = await tx.servicePoint.findUnique({
        where: { id: point.id },
        select: { id: true, areaId: true, zoneId: true, nameEn: true, lat: true, lng: true },
      });
      if (existing) {
        assertFixtureMatch(
          existing.areaId === areaId &&
            existing.zoneId === zoneId &&
            existing.nameEn === point.nameEn &&
            Math.abs(Number(existing.lat) - point.lat) < 0.000001 &&
            Math.abs(Number(existing.lng) - point.lng) < 0.000001,
          'A service-point fixture ID is already occupied.',
        );
        tally.servicePoints.skipped += 1;
      } else {
        const createdAt = makeDate(30 - index);
        await tx.$executeRaw`
          INSERT INTO "service_points"
            ("id", "area_id", "zone_id", "name_ar", "name_en", "lat", "lng", "location", "display_order", "is_active", "created_at", "updated_at")
          VALUES (
            ${point.id}::uuid,
            ${areaId}::uuid,
            ${zoneId}::uuid,
            ${point.nameAr},
            ${point.nameEn},
            ${point.lat}::numeric,
            ${point.lng}::numeric,
            ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326),
            ${index},
            true,
            ${createdAt},
            ${createdAt}
          )
        `;
        tally.servicePoints.inserted += 1;
      }
    }
    return tally;
  });

  for (const kind of ['serviceAreas', 'serviceZones', 'servicePoints'] as const) {
    counts[kind].inserted += result[kind].inserted;
    counts[kind].skipped += result[kind].skipped;
  }
}

async function ensureRoutes(): Promise<void> {
  for (let index = 0; index < routes.length; index += 1) {
    const route = routes[index]!;
    const createdAt = makeDate(10 - index);
    const existing = await prisma.route.findUnique({
      where: { id: route.id },
      select: {
        areaId: true,
        originZoneId: true,
        originPointId: true,
        destinationPointId: true,
        serviceType: true,
        fareAmount: true,
        descriptionEn: true,
      },
    });
    if (existing) {
      const matches =
        existing.areaId === areaId &&
        existing.originZoneId === zoneId &&
        existing.originPointId === originPointId &&
        existing.destinationPointId === route.destinationPointId &&
        existing.serviceType === route.serviceType &&
        Number(existing.fareAmount) === route.fareAmount &&
        existing.descriptionEn === route.descriptionEn;
      if (matches) outcome('routes', 'skipped');
      else noteConflict('routes', 'A route fixture ID is already occupied by different data.');
      continue;
    }

    await prisma.route.create({
      data: {
        id: route.id,
        areaId,
        originZoneId: zoneId,
        originPointId,
        destinationPointId: route.destinationPointId,
        serviceType: route.serviceType,
        fareAmount: new Prisma.Decimal(route.fareAmount),
        currency: 'EGP',
        adminRouteGeometry: {
          type: 'LineString',
          coordinates: [
            [origin.lng, origin.lat],
            [route.destination.lng, route.destination.lat],
          ],
        },
        descriptionAr: route.descriptionAr,
        descriptionEn: route.descriptionEn,
        isActive: true,
        createdAt,
        updatedAt: createdAt,
      },
    });
    outcome('routes', 'inserted');
  }
}

async function verifySeed(): Promise<void> {
  const customerIds = customers.map((item) => item.id);
  const captainIds = captains.map((item) => item.id);
  const applicantIds = applicants.map((item) => item.id);
  const allCaptainUserIds = [...captainIds, ...applicantIds];
  const expectedPhones = [...customers, ...captains, ...applicants].map((item) => item.phone);

  const [
    customerRows,
    captainRows,
    applicantRows,
    identities,
    phoneRows,
    applicationRows,
    routeRows,
    geometry,
  ] = await Promise.all([
    prisma.customerProfile.findMany({
      where: { userId: { in: customerIds } },
      select: {
        userId: true,
        fullName: true,
        user: { select: { role: true, status: true, phone: true } },
      },
    }),
    prisma.captainProfile.findMany({
      where: { userId: { in: captainIds } },
      select: {
        userId: true,
        fullName: true,
        approvalStatus: true,
        nationalIdentityUserId: true,
        user: { select: { role: true, status: true, phone: true } },
        documents: { select: { docType: true, verificationStatus: true } },
      },
    }),
    prisma.user.findMany({
      where: { id: { in: applicantIds } },
      select: {
        id: true,
        role: true,
        status: true,
        captainProfile: { select: { userId: true } },
      },
    }),
    prisma.captainNationalIdentity.findMany({
      where: { userId: { in: allCaptainUserIds } },
      select: { userId: true, nationalId: true },
    }),
    prisma.user.findMany({
      where: { phone: { in: expectedPhones } },
      select: { id: true, phone: true, status: true },
    }),
    prisma.captainApplication.findMany({
      where: { userId: { in: [...captainIds.slice(0, 1), ...applicantIds] } },
      select: {
        userId: true,
        status: true,
        reviewedByUserId: true,
        rejectionReason: true,
        reviewedAt: true,
        nationalIdentityUserId: true,
        documents: { select: { docType: true, storageKey: true } },
        user: {
          select: {
            role: true,
            status: true,
            captainProfile: { select: { userId: true, approvalStatus: true } },
          },
        },
      },
    }),
    prisma.route.findMany({
      where: { id: { in: routes.map((route) => route.id) } },
      select: {
        id: true,
        serviceType: true,
        areaId: true,
        originZone: { select: { id: true, areaId: true } },
        originPoint: { select: { id: true, areaId: true } },
        destinationPoint: { select: { id: true, areaId: true } },
      },
    }),
    prisma.$queryRaw<Array<{ isValid: boolean; geometryType: string }>>`
        SELECT
          ST_IsValid("boundary") AS "isValid",
          ST_GeometryType("boundary") AS "geometryType"
        FROM "service_zones"
        WHERE "id" = ${zoneId}::uuid
      `,
  ]);

  if (
    customerRows.length !== customers.length ||
    new Set(customerRows.map((row) => row.userId)).size !== customers.length ||
    customerRows.some(
      (row) =>
        row.user.role !== UserRole.CUSTOMER ||
        row.user.status !== UserStatus.ACTIVE ||
        row.user.phone === null,
    ) ||
    new Set(customerRows.map((row) => row.fullName)).size !== customers.length
  ) {
    throw new Error('Customer seed verification failed.');
  }
  if (
    captainRows.length !== captains.length ||
    new Set(captainRows.map((row) => row.userId)).size !== captains.length ||
    captainRows.some(
      (row) =>
        row.user.role !== UserRole.CAPTAIN ||
        row.user.status !== UserStatus.ACTIVE ||
        row.approvalStatus !== CaptainApprovalStatus.APPROVED ||
        row.nationalIdentityUserId !== row.userId ||
        !requiredApplicationDocuments.every((docType) =>
          row.documents.some(
            (document) =>
              document.docType === docType &&
              document.verificationStatus === DocVerificationStatus.APPROVED,
          ),
        ),
    )
  ) {
    throw new Error('Captain profile or document relationship verification failed.');
  }
  if (
    applicantRows.length !== applicants.length ||
    applicantRows.some(
      (row) =>
        row.role !== UserRole.CAPTAIN ||
        row.status !== UserStatus.ACTIVE ||
        row.captainProfile !== null,
    )
  ) {
    throw new Error('Additional captain applicant verification failed.');
  }
  const nationalIds = identities.map((identity) => identity.nationalId);
  if (
    identities.length !== allCaptainUserIds.length ||
    new Set(identities.map((identity) => identity.userId)).size !== allCaptainUserIds.length ||
    new Set(nationalIds).size !== allCaptainUserIds.length ||
    nationalIds.some((nationalId) => !/^\d{14}$/.test(nationalId))
  ) {
    throw new Error('National ID uniqueness or format verification failed.');
  }
  const phones = phoneRows.map((user) => user.phone);
  if (
    phoneRows.length !== expectedPhones.length ||
    new Set(phones).size !== expectedPhones.length ||
    phones.some((phone) => phone === null || normalizeEgyptianMobilePhone(phone) !== phone)
  ) {
    throw new Error('Egyptian mobile uniqueness or normalization verification failed.');
  }

  const expectedStatuses = new Map<string, CaptainApplicationStatus>([
    [captains[0]!.id, CaptainApplicationStatus.APPROVED],
    [applicants[0]!.id, CaptainApplicationStatus.PENDING],
    [applicants[1]!.id, CaptainApplicationStatus.REJECTED],
  ]);
  if (
    applicationRows.length !== expectedStatuses.size ||
    applicationRows.some((application) => {
      const requiredDocs = new Set(application.documents.map((document) => document.docType));
      const requiredDocsPresent = requiredApplicationDocuments.every((docType) =>
        requiredDocs.has(docType),
      );
      const approvedCaptainIsLinked =
        application.status !== CaptainApplicationStatus.APPROVED ||
        (application.user.captainProfile?.userId === application.userId &&
          application.user.captainProfile.approvalStatus === CaptainApprovalStatus.APPROVED);
      return (
        application.status !== expectedStatuses.get(application.userId) ||
        application.nationalIdentityUserId !== application.userId ||
        application.reviewedByUserId !== null ||
        application.user.role !== UserRole.CAPTAIN ||
        application.user.status !== UserStatus.ACTIVE ||
        application.documents.length !== requiredApplicationDocuments.length ||
        !requiredDocsPresent ||
        !approvedCaptainIsLinked ||
        (application.status === CaptainApplicationStatus.REJECTED &&
          !application.rejectionReason) ||
        (application.status !== CaptainApplicationStatus.PENDING && !application.reviewedAt)
      );
    })
  ) {
    throw new Error('Captain application status, documents, or relationship verification failed.');
  }

  const routeTypes = new Map<OrderType, number>([
    [OrderType.RIDE, 0],
    [OrderType.DELIVERY, 0],
  ]);
  if (routeRows.length !== routes.length)
    throw new Error('Route fixture count verification failed.');
  for (const route of routeRows) {
    routeTypes.set(route.serviceType, (routeTypes.get(route.serviceType) ?? 0) + 1);
    if (
      route.areaId !== areaId ||
      route.originZone.id !== zoneId ||
      route.originZone.areaId !== areaId ||
      route.originPoint?.id !== originPointId ||
      route.originPoint.areaId !== areaId ||
      route.destinationPoint.areaId !== areaId
    ) {
      throw new Error('Route geography relationship verification failed.');
    }
  }
  if (routeTypes.get(OrderType.RIDE) !== 3 || routeTypes.get(OrderType.DELIVERY) !== 3) {
    throw new Error('Route service-type verification failed.');
  }
  if (
    geometry.length !== 1 ||
    !geometry[0]!.isValid ||
    !['ST_Polygon', 'ST_MultiPolygon'].includes(geometry[0]!.geometryType)
  ) {
    throw new Error('PostGIS service-zone geometry verification failed.');
  }

  for (let index = 0; index < applicationSeedsForVerification.length; index += 1) {
    const documents = applicationDocuments(
      index,
      applicationSeedsForVerification[index]!.createdAt,
    );
    for (const document of documents) {
      const image = await readFile(join(storageRoot, document.storageKey));
      if (!image.subarray(0, imageSignature.length).equals(imageSignature)) {
        throw new Error('A private application test image fixture failed its PNG signature check.');
      }
    }
  }
}

let applicationSeedsForVerification: CaptainApplicationSeed[] = [];

function printSummary(): void {
  console.log('[BASYTA development seed] inserted / skipped / updated');
  for (const [kind, count] of Object.entries(counts)) {
    console.log(`  ${kind}: ${count.inserted} / ${count.skipped} / ${count.updated}`);
  }
  if (problems.length) {
    console.warn(`  safe skips due to existing conflicts: ${problems.length}`);
    for (const problem of problems) console.warn(`  - ${problem}`);
  }
}

async function main(): Promise<void> {
  loadWorkspaceEnvironment();
  assertSafeTarget();
  prisma = new PrismaClient();

  try {
    await ensureCustomers();
    await ensureCaptains();
    await ensureApplicants();
    applicationSeedsForVerification = buildApplications();
    await ensureApplications(applicationSeedsForVerification);
    await ensureGeography();
    await ensureRoutes();
    if (problems.length) {
      throw new Error(
        'One or more fixture conflicts were skipped to avoid overwriting existing data.',
      );
    }
    await verifySeed();
    printSummary();
    console.log('[BASYTA development seed] verification passed.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  printSummary();
  const message = error instanceof Error ? error.message : 'Unknown seed failure.';
  const connectionString = process.env.DATABASE_URL;
  console.error(
    `[BASYTA development seed] failed: ${connectionString ? message.replaceAll(connectionString, '[DATABASE_URL]') : message}`,
  );
  process.exitCode = 1;
});
