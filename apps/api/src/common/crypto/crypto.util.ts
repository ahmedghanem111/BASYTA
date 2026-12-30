import { createHash, createHmac, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(scrypt);

export interface JwtPayloadBase {
  sub: string;
  role: string;
  jti: string;
  sid?: string;
  iat: number;
  exp: number;
  permissions?: string[];
}

export async function hashPasswordScrypt(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPasswordScrypt(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  if (derived.length !== expectedBuf.length) return false;
  return timingSafeEqual(derived, expectedBuf);
}

/**
 * Generates a 4-digit OTP ("0000"-"9999") using cryptographically secure randomInt.
 */
export function generateFourDigitOtp(): string {
  return randomInt(0, 10000).toString().padStart(4, '0');
}

/**
 * Computes context-bound HMAC-SHA256 for 4-digit OTPs using an external secret (ADR-013).
 */
export function computeOtpHmac(
  secret: string,
  purpose: string,
  targetId: string,
  salt: string,
  otp: string,
): string {
  return createHmac('sha256', secret)
    .update(`${purpose}:${targetId}:${salt}:${otp}`)
    .digest('hex');
}

/**
 * Verifies a 4-digit OTP against current and optional previous rotation secret in constant time.
 */
export function verifyOtpHmac(params: {
  currentSecret: string;
  previousSecret?: string;
  purpose: string;
  targetId: string;
  salt: string;
  otp: string;
  expectedHmac: string;
}): boolean {
  const expectedBuf = Buffer.from(params.expectedHmac, 'hex');
  const secrets = [params.currentSecret, params.previousSecret].filter(
    (s): s is string => typeof s === 'string' && s.length > 0,
  );

  for (const secret of secrets) {
    const candidate = Buffer.from(
      computeOtpHmac(secret, params.purpose, params.targetId, params.salt, params.otp),
      'hex',
    );
    if (candidate.length === expectedBuf.length && timingSafeEqual(candidate, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

export function signJwtHs256(
  payload: Omit<JwtPayloadBase, 'iat' | 'exp' | 'jti'>,
  secret: string,
  ttlSeconds: number,
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: JwtPayloadBase = {
    ...payload,
    jti: randomUUID(),
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerEncoded = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadEncoded = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${headerEncoded}.${payloadEncoded}`;
  const sig = createHmac('sha256', secret).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function verifyJwtHs256<T extends JwtPayloadBase = JwtPayloadBase>(
  token: string,
  secret: string,
): T | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = createHmac('sha256', secret).update(signingInput).digest();
  const actualSig = base64UrlDecode(sigB64);

  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  try {
    const decoded = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as T;
    const now = Math.floor(Date.now() / 1000);
    if (typeof decoded.exp !== 'number' || decoded.exp <= now) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function parseDurationToSeconds(ttl: string, fallbackSeconds: number): number {
  const match = /^(\d+)([smhd])$/.exec(ttl.trim());
  if (!match) return fallbackSeconds;
  const value = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
  return value * (multipliers[unit] ?? 1);
}
