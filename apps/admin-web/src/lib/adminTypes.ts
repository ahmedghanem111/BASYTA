export type UserStatus = 'ACTIVE' | 'SUSPENDED';
export type CaptainApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type CaptainAvailability = 'AVAILABLE' | 'BUSY' | 'UNAVAILABLE';

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminCustomerItem {
  id: string;
  phone: string;
  status: UserStatus;
  preferredLang: string;
  createdAt: string;
  customerProfile: {
    userId: string;
    fullName: string | null;
    defaultNotes: string | null;
  } | null;
}

export interface CaptainDocumentItem {
  id: string;
  documentType: string;
  status: string;
  storageKey?: string | null;
  fileUrl?: string | null;
  rejectionReason?: string | null;
  createdAt: string;
}

export interface AdminCaptainItem {
  userId: string;
  fullName: string | null;
  vehicleType: string;
  plateNumber: string | null;
  approvalStatus: CaptainApprovalStatus;
  rejectionReason: string | null;
  availability: CaptainAvailability;
  createdAt: string;
  user: {
    id: string;
    phone: string;
    status: UserStatus;
    createdAt: string;
  };
  documents: CaptainDocumentItem[];
}

export interface AdminOrderSummary {
  id: string;
  orderNumber?: string | null;
  status: string;
  fareAmount: string | number;
  createdAt: string;
  pickupAddress?: string | null;
  dropoffAddress?: string | null;
  captainId?: string | null;
}

export interface AdminOrdersSearchResponse {
  rides: AdminOrderSummary[];
  deliveries: AdminOrderSummary[];
  page: number;
  limit: number;
}

export interface FinancialOverviewResponse {
  currency: string;
  totalCaptainEntitlements: string;
  totalCaptainDirectCash: string;
  totalHeldByPlatform: string;
  totalCaptainDebt: string;
  totalConfirmedCaptainPayments: string;
  totalCustomerOutstandingDebt: string;
  totalPlatformCommissions: string;
  totalCancellationPlatformShare: string;
  completedCommissionedOrders: number;
  pendingPaymentsCount: number;
  openObjectionsCount: number;
}

export interface SettlementPeriodItem {
  id: string;
  periodKey: string;
  captainId: string;
  status: string;
  periodStart?: string;
  periodEnd?: string;
  _count?: {
    items: number;
    objections: number;
  };
}

export type OrderType = 'RIDE' | 'DELIVERY' | 'RIDE_OR_DELIVERY';

export interface ServiceAreaItem {
  id: string;
  nameAr: string;
  nameEn: string;
  centerLat: number;
  centerLng: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceZoneItem {
  id: string;
  areaId: string;
  nameAr: string;
  nameEn: string;
  priority: number;
  isActive: boolean;
  boundaryGeoJson: string;
  createdAt: string;
  updatedAt: string;
}

export interface ServicePointItem {
  id: string;
  areaId: string;
  zoneId: string;
  nameAr: string;
  nameEn: string;
  lat: number;
  lng: number;
  displayOrder: number;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminRouteItem {
  id: string;
  areaId: string;
  originZoneId: string;
  originPointId: string | null;
  destinationPointId: string;
  serviceType: OrderType;
  fareAmount: string | number;
  adminRouteGeometry: Record<string, unknown> | null;
  descriptionAr: string | null;
  descriptionEn: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  originZone?: { id: string; nameAr: string; nameEn: string };
  destinationPoint?: { id: string; nameAr: string; nameEn: string; lat: number; lng: number };
}

function isValidCoordinatePair(pos: unknown): pos is [number, number] {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const [lng, lat] = pos;
  return (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function isClosedPolygonRing(ring: unknown): boolean {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const pos of ring) {
    if (!isValidCoordinatePair(pos)) return false;
  }
  const first = ring[0] as [number, number];
  const last = ring[ring.length - 1] as [number, number];
  return first[0] === last[0] && first[1] === last[1];
}

export function parseAndValidateZoneGeoJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.type === 'Polygon') {
      if (!Array.isArray(obj.coordinates) || obj.coordinates.length === 0) return null;
      return obj.coordinates.every(isClosedPolygonRing) ? obj : null;
    }
    if (obj.type === 'MultiPolygon') {
      if (!Array.isArray(obj.coordinates) || obj.coordinates.length === 0) return null;
      const valid = obj.coordinates.every(
        (poly) => Array.isArray(poly) && poly.length > 0 && poly.every(isClosedPolygonRing),
      );
      return valid ? obj : null;
    }
    return null;
  } catch {
    return null;
  }
}

export interface OrderStatusHistoryItem {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  actorRole: string;
  actorUserId?: string | null;
  reason?: string | null;
  createdAt: string;
}

export interface OrderCancellationItem {
  id: string;
  cancelledByRole: string;
  cancelledByUserId?: string | null;
  reason: string;
  feeAssessed?: string | number | null;
  createdAt: string;
}

export interface AdminOrderDetails extends AdminOrderSummary {
  customerId?: string;
  originZoneId?: string;
  destinationPointId?: string;
  destinationPoint?: { id: string; nameAr: string; nameEn: string } | null;
  statusHistory: OrderStatusHistoryItem[];
  cancellation: OrderCancellationItem | null;
}

export type LocationFreshness = 'FRESH' | 'STALE' | 'RECOVERED';

export interface ActiveCaptainLocationItem {
  captainId: string;
  orderType: OrderType;
  orderId: string;
  freshness: LocationFreshness;
  staleSince: string | null;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  capturedAt: string;
  receivedAt: string;
}

export interface OrderLocationHistoryItem {
  id: string;
  captainId: string;
  trackingSessionId: string;
  locationSequence: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  speedMps: number | null;
  headingDegrees: number | null;
  isBuffered: boolean;
  capturedAt: string;
  receivedAt: string;
}

export interface OrderLocationHistoryResponse {
  orderType: OrderType;
  orderId: string;
  items: OrderLocationHistoryItem[];
  total: number;
  page: number;
  limit: number;
}

export interface PlatformSettingItem {
  key: string;
  valueJson: Record<string, unknown>;
  description: string;
  updatedBy: string | null;
  updatedAt: string;
}

export interface FinancialReportsResponse {
  currency: string;
  rides: {
    count: number;
    grossFares: string;
    platformCommission: string;
    captainNet: string;
  };
  deliveries: {
    count: number;
    grossDeliveryFees: string;
    platformCommission: string;
    captainNet: string;
  };
}

export interface AuditLogItem {
  id: string;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  beforeJson: Record<string, unknown> | null;
  afterJson: Record<string, unknown> | null;
  ipAddress: string | null;
  requestId: string | null;
  createdAt: string;
}

export function parseValidJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function parseAndValidateLineStringGeoJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.type !== 'LineString') return null;
    if (!Array.isArray(obj.coordinates) || obj.coordinates.length < 2) return null;
    return obj.coordinates.every(isValidCoordinatePair) ? obj : null;
  } catch {
    return null;
  }
}

export function hasTokenPermission(
  accessToken: string | null,
  tokenPermissions: string[] | null,
  permission: string,
): boolean {
  if (!accessToken || !tokenPermissions) return false;
  return tokenPermissions.includes(permission);
}

export function formatAdminDate(value: string, locale: 'ar' | 'en'): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
