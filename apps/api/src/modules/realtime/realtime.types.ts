import { OrderType, UserRole } from '@prisma/client';
import { IsEnum, IsUUID } from 'class-validator';

export interface RealtimePrincipal {
  userId: string;
  role: UserRole;
  permissions: string[];
  sessionId?: string;
  jwtExp: number;
}

export interface SocketAuthState {
  token: string;
  principal: RealtimePrincipal;
}

export class JoinOrderRoomDto {
  @IsEnum(OrderType)
  orderType!: OrderType;

  @IsUUID()
  orderId!: string;
}

export class JoinUserRoomDto {
  @IsUUID()
  userId!: string;
}

export function formatUserRoom(userId: string): string {
  return `user:${userId}`;
}

export function formatOrderRoom(orderType: OrderType, orderId: string): string {
  return `order:${orderType}:${orderId}`;
}

export function formatLocationOrderRoom(orderType: OrderType, orderId: string): string {
  return `location:order:${orderType}:${orderId}`;
}

export const ADMIN_MONITORING_ROOM = 'admin:monitoring';
export const ADMIN_LOCATIONS_ROOM = 'admin:locations';
export const MAX_ADMIN_LOCATIONS_ROOMS_PER_SOCKET = 1;
export const MAX_ORDER_LOCATION_ROOMS_PER_SOCKET = 50;
