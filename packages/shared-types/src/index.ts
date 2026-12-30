export enum UserRole {
  CUSTOMER = 'CUSTOMER',
  CAPTAIN = 'CAPTAIN',
  ADMIN = 'ADMIN',
}

export enum ServiceType {
  RIDE = 'RIDE',
  DELIVERY = 'DELIVERY',
}

export enum RideStatus {
  REQUESTED = 'REQUESTED',
  SEARCHING_FOR_CAPTAIN = 'SEARCHING_FOR_CAPTAIN',
  ACCEPTED = 'ACCEPTED',
  CAPTAIN_ARRIVING = 'CAPTAIN_ARRIVING',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
}

export enum DeliveryStatus {
  REQUESTED = 'REQUESTED',
  SEARCHING_FOR_CAPTAIN = 'SEARCHING_FOR_CAPTAIN',
  ACCEPTED = 'ACCEPTED',
  CAPTAIN_GOING_TO_PICKUP = 'CAPTAIN_GOING_TO_PICKUP',
  PACKAGE_PICKED_UP = 'PACKAGE_PICKED_UP',
  IN_DELIVERY = 'IN_DELIVERY',
  DELIVERED = 'DELIVERED',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
}

export enum CaptainApprovalStatus {
  PENDING = 'PENDING',
  UNDER_REVIEW = 'UNDER_REVIEW',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  SUSPENDED = 'SUSPENDED',
}

export enum CaptainAvailability {
  AVAILABLE = 'AVAILABLE',
  UNAVAILABLE = 'UNAVAILABLE',
}

export enum VehicleType {
  MOTORCYCLE = 'MOTORCYCLE',
  TRICYCLE = 'TRICYCLE',
}

export enum DeliveryPayer {
  SENDER = 'SENDER',
  RECEIVER = 'RECEIVER',
}

export enum PaymentMethod {
  CASH = 'CASH',
}

export enum SettlementStatus {
  DRAFT = 'DRAFT',
  CALCULATED = 'CALCULATED',
  REVIEWED = 'REVIEWED',
  APPROVED = 'APPROVED',
  PAID = 'PAID',
  PARTIALLY_PAID = 'PARTIALLY_PAID',
}

export interface ApiErrorEnvelope {
  statusCode: number;
  code: string;
  messageKey: string;
  details?: Record<string, unknown>;
  timestamp: string;
  requestId: string;
}

export interface HealthCheckResponse {
  status: 'ok' | 'degraded' | 'error';
  service: string;
  environment: string;
  timestamp: string;
  database?: {
    status: 'up' | 'down';
    postgis?: 'available' | 'unavailable' | 'unchecked';
  };
}

export * from './realtime-events';
export * from './tracking-contracts';
export * from './phone';
