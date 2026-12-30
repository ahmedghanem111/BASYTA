import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RateLimitGuard } from './rate-limit.guard';

describe('RateLimitGuard (Principal + IP Isolation & Retry-After)', () => {
  const reflector = {
    getAllAndOverride: jest.fn(() => ({ max: 2, windowMs: 60_000, keyPrefix: 'test_fin' })),
  } as unknown as Reflector;

  const guard = new RateLimitGuard(reflector);

  function makeContext(userId: string | undefined, ip = '127.0.0.1'): {
    ctx: ExecutionContext;
    headers: Record<string, string>;
  } {
    const headers: Record<string, string> = {};
    const ctx = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({ ip, user: userId ? { userId } : undefined }),
        getResponse: () => ({
          setHeader: (k: string, v: string) => {
            headers[k] = v;
          },
        }),
      }),
    } as unknown as ExecutionContext;
    return { ctx, headers };
  }

  beforeEach(() => {
    guard.resetAll();
  });

  it('isolates authenticated users on the same IP and sets Retry-After on 429', () => {
    const u1 = makeContext('user-1');
    const u2 = makeContext('user-2');

    expect(guard.canActivate(u1.ctx)).toBe(true);
    expect(guard.canActivate(u1.ctx)).toBe(true);
    expect(() => guard.canActivate(u1.ctx)).toThrow(HttpException);
    expect(Number(u1.headers['Retry-After'])).toBeGreaterThanOrEqual(1);

    // Second user on same IP is isolated
    expect(guard.canActivate(u2.ctx)).toBe(true);
  });
});
