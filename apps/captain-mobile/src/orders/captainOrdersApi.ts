import { DeliveryPayer, ServiceType } from '@basyta/shared-types';
import { captainApiFetch } from '../lib/apiClient';

export interface BackendCaptainOfferOrderRaw {
  id: string;
  orderNumber?: string;
  fareAmount?: string | number;
  currency?: string;
  pickupLat?: number;
  pickupLng?: number;
  destinationPointId?: string;
  payer?: `${DeliveryPayer}` | string;
  deliveryDescription?: string;
}

export interface BackendCaptainOfferRaw {
  id: string;
  captainId?: string;
  orderType: ServiceType | string;
  rideOrderId?: string | null;
  deliveryOrderId?: string | null;
  status: string;
  expiresAt?: string;
  createdAt?: string;
  rideOrder?: BackendCaptainOfferOrderRaw | null;
  deliveryOrder?: BackendCaptainOfferOrderRaw | null;
}

export interface CaptainOrderOfferDto {
  offerId: string;
  orderType: ServiceType;
  orderId: string;
  status: string;
  orderNumber?: string;
  fareAmount?: string;
  currency?: string;
  pickupLat?: number;
  pickupLng?: number;
  destinationPointId?: string;
  expiresAt?: string;
  createdAt?: string;
  payer?: `${DeliveryPayer}`;
  deliveryDescription?: string;
}

export interface CaptainActiveAssignmentDto {
  orderType: ServiceType;
  orderId: string;
  captainId?: string;
  status: string;
  assignedAt?: string;
}

export interface ServicePointDestinationDto {
  id: string;
  areaId?: string;
  zoneId?: string;
  nameAr: string;
  nameEn: string;
  lat?: number;
  lng?: number;
  displayOrder?: number;
  isActive?: boolean;
}

export interface DestinationsPageResponse {
  items: ServicePointDestinationDto[];
  total: number;
  page: number;
  limit: number;
}

export const DESTINATIONS_PAGE_LIMIT = 100;
export const MAX_DESTINATIONS_PAGES = 10;

export interface DeclineCaptainOfferResponse {
  id: string;
  status: string;
  respondedAt?: string;
}

function isValidOfferOrderType(value: unknown): value is ServiceType {
  return value === ServiceType.RIDE || value === ServiceType.DELIVERY;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function normalizeCaptainOffer(raw: unknown): CaptainOrderOfferDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<BackendCaptainOfferRaw>;
  if (!isNonEmptyString(candidate.id) || !isValidOfferOrderType(candidate.orderType)) {
    return null;
  }
  if (!isNonEmptyString(candidate.status)) {
    return null;
  }

  const isRide = candidate.orderType === ServiceType.RIDE;
  const nestedOrder = isRide ? candidate.rideOrder : candidate.deliveryOrder;
  const rawOrderId = isRide ? candidate.rideOrderId : candidate.deliveryOrderId;
  const orderId = isNonEmptyString(rawOrderId)
    ? rawOrderId
    : nestedOrder && isNonEmptyString(nestedOrder.id)
      ? nestedOrder.id
      : null;

  if (!orderId) {
    return null;
  }

  const normalized: CaptainOrderOfferDto = {
    offerId: candidate.id,
    orderType: candidate.orderType,
    orderId,
    status: candidate.status,
  };

  if (isNonEmptyString(candidate.expiresAt)) {
    normalized.expiresAt = candidate.expiresAt;
  }
  if (isNonEmptyString(candidate.createdAt)) {
    normalized.createdAt = candidate.createdAt;
  }

  if (nestedOrder && typeof nestedOrder === 'object') {
    if (isNonEmptyString(nestedOrder.orderNumber)) {
      normalized.orderNumber = nestedOrder.orderNumber;
    }
    if (typeof nestedOrder.fareAmount === 'string' && nestedOrder.fareAmount.trim().length > 0) {
      normalized.fareAmount = nestedOrder.fareAmount;
    } else if (typeof nestedOrder.fareAmount === 'number' && Number.isFinite(nestedOrder.fareAmount)) {
      normalized.fareAmount = String(nestedOrder.fareAmount);
    }
    if (isNonEmptyString(nestedOrder.currency)) {
      normalized.currency = nestedOrder.currency;
    }
    if (typeof nestedOrder.pickupLat === 'number' && Number.isFinite(nestedOrder.pickupLat)) {
      normalized.pickupLat = nestedOrder.pickupLat;
    }
    if (typeof nestedOrder.pickupLng === 'number' && Number.isFinite(nestedOrder.pickupLng)) {
      normalized.pickupLng = nestedOrder.pickupLng;
    }
    if (isNonEmptyString(nestedOrder.destinationPointId)) {
      normalized.destinationPointId = nestedOrder.destinationPointId;
    }
    if (!isRide) {
      if (nestedOrder.payer === DeliveryPayer.SENDER || nestedOrder.payer === DeliveryPayer.RECEIVER) {
        normalized.payer = nestedOrder.payer;
      }
      if (isNonEmptyString(nestedOrder.deliveryDescription)) {
        normalized.deliveryDescription = nestedOrder.deliveryDescription;
      }
    }
  }

  return normalized;
}

export function normalizeCaptainOffers(rawList: unknown): CaptainOrderOfferDto[] {
  if (!Array.isArray(rawList)) return [];
  const results: CaptainOrderOfferDto[] = [];
  for (const item of rawList) {
    const normalized = normalizeCaptainOffer(item);
    if (normalized) {
      results.push(normalized);
    }
  }
  return results;
}

export async function fetchCaptainOffers(): Promise<CaptainOrderOfferDto[]> {
  const raw = await captainApiFetch<BackendCaptainOfferRaw[] | null>('/captain/orders/offers');
  return normalizeCaptainOffers(raw);
}

export async function fetchCaptainActiveAssignment(): Promise<CaptainActiveAssignmentDto | null> {
  const raw = await captainApiFetch<(Partial<CaptainActiveAssignmentDto> & { orderType: ServiceType; orderId: string }) | null>(
    '/captain/orders/active-assignment',
  );
  if (!raw) return null;
  return {
    orderType: raw.orderType,
    orderId: raw.orderId,
    captainId: raw.captainId,
    status: raw.status ?? 'ACCEPTED',
    ...(isNonEmptyString(raw.assignedAt) ? { assignedAt: raw.assignedAt } : {}),
  };
}

export async function fetchDestinationCatalog(
  maxPages: number = MAX_DESTINATIONS_PAGES,
): Promise<ServicePointDestinationDto[]> {
  const boundedMaxPages = Math.max(1, Math.min(maxPages, MAX_DESTINATIONS_PAGES));
  const seen = new Map<string, ServicePointDestinationDto>();

  for (let page = 1; page <= boundedMaxPages; page += 1) {
    const response = await captainApiFetch<DestinationsPageResponse | null>(
      `/maps/destinations?page=${page}&limit=${DESTINATIONS_PAGE_LIMIT}`,
    );
    const items = Array.isArray(response?.items) ? response.items : [];
    for (const item of items) {
      if (item && isNonEmptyString(item.id)) {
        seen.set(item.id, {
          id: item.id,
          areaId: item.areaId,
          zoneId: item.zoneId,
          nameAr: typeof item.nameAr === 'string' ? item.nameAr : '',
          nameEn: typeof item.nameEn === 'string' ? item.nameEn : '',
          lat: item.lat,
          lng: item.lng,
          displayOrder: item.displayOrder,
          isActive: item.isActive,
        });
      }
    }

    const total = typeof response?.total === 'number' && Number.isFinite(response.total)
      ? response.total
      : items.length;
    if (items.length === 0 || items.length < DESTINATIONS_PAGE_LIMIT || seen.size >= total) {
      break;
    }
  }

  return Array.from(seen.values());
}

export async function acceptCaptainOffer(
  orderType: ServiceType,
  orderId: string,
): Promise<CaptainActiveAssignmentDto> {
  return captainApiFetch<CaptainActiveAssignmentDto>(
    `/captain/orders/offers/${orderType}/${orderId}/accept`,
    { method: 'POST' },
  );
}

export async function declineCaptainOffer(
  orderType: ServiceType,
  orderId: string,
): Promise<DeclineCaptainOfferResponse> {
  return captainApiFetch<DeclineCaptainOfferResponse>(
    `/captain/orders/offers/${orderType}/${orderId}/decline`,
    { method: 'POST' },
  );
}

export async function updateRideOrderStatus(
  orderId: string,
  status: string,
): Promise<{ id: string; status: string }> {
  return captainApiFetch<{ id: string; status: string }>(`/captain/orders/rides/${orderId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function updateDeliveryOrderStatus(
  orderId: string,
  status: string,
): Promise<{ id: string; status: string }> {
  return captainApiFetch<{ id: string; status: string }>(
    `/captain/orders/deliveries/${orderId}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    },
  );
}

export async function completeDeliveryOrder(
  orderId: string,
  podOtp: string,
  podPhotoStorageKey?: string,
): Promise<{ id: string; status: string }> {
  if (!/^\d{4}$/.test(podOtp)) {
    throw new Error('INVALID_POD_OTP_FORMAT');
  }
  const payload: { podOtp: string; podPhotoStorageKey?: string } = { podOtp };
  if (podPhotoStorageKey !== undefined && podPhotoStorageKey.trim().length > 0) {
    payload.podPhotoStorageKey = podPhotoStorageKey;
  }
  return captainApiFetch<{ id: string; status: string }>(
    `/captain/orders/deliveries/${orderId}/complete`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}
