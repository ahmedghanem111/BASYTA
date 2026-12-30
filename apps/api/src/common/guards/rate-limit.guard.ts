import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import {
  AuthenticatedPrincipal,
  RATE_LIMIT_KEY,
  RateLimitOptions,
} from '../decorators/auth.decorators';

interface BucketEntry {
  timestamps: number[];
}

/**
 * In-memory sliding-window rate limiter.
 * Uses authenticated principal userId + IP when authenticated, or IP alone for public endpoints.
 * Limitation: in-memory Map is single-process only (not shared across multiple horizontally scaled instances).
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private static readonly buckets = new Map<string, BucketEntry>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!options) return true;

    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: AuthenticatedPrincipal }>();
    const res = http.getResponse<Response>();
    const ip = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    const userId = req.user?.userId;
    const key = userId ? `${options.keyPrefix}:u:${userId}:ip:${ip}` : `${options.keyPrefix}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;

    const entry = RateLimitGuard.buckets.get(key) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);

    if (entry.timestamps.length >= options.max) {
      const oldest = entry.timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      if (typeof res?.setHeader === 'function') {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      throw new HttpException(
        {
          code: 'RATE_LIMIT_EXCEEDED',
          messageKey: 'common.errorGeneric',
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    entry.timestamps.push(now);
    RateLimitGuard.buckets.set(key, entry);
    return true;
  }

  resetAll(): void {
    RateLimitGuard.buckets.clear();
  }
}
