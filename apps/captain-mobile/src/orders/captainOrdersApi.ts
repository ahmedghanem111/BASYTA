import { ServiceType } from '@basyta/shared-types';
import { captainApiFetch } from '../lib/apiClient';

export interface CaptainOrderOfferDto {
  orderType: ServiceType;
  orderId: string;
  status: string;
  fixedFareEgp?: number;
  expiresAt?: string;
}

export interface CaptainActiveAssignmentDto {
  orderType: ServiceType;
  orderId: string;
  captainId?: string;
  status: string;
}

export async function fetchCaptainOffers(): Promise<CaptainOrderOfferDto[]> {
  return captainApiFetch<CaptainOrderOfferDto[]>('/captain/orders/offers');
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
  };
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
  otpCode: string,
): Promise<{ id: string; status: string }> {
  return captainApiFetch<{ id: string; status: string }>(
    `/captain/orders/deliveries/${orderId}/complete`,
    {
      method: 'POST',
      body: JSON.stringify({ otpCode }),
    },
  );
}
