import { describe, expect, it } from 'vitest';
import { validateApiEnv } from './index';

describe('validateApiEnv', () => {
  const validDevEnv = {
    NODE_ENV: 'development',
    API_PORT: '4100',
    DATABASE_URL: 'postgresql://user:pass@localhost:5435/basyta_dev',
    CORS_ORIGINS: 'http://localhost:5180',
    JWT_ACCESS_SECRET: 'dev-only-placeholder-access-key-1234',
    JWT_REFRESH_SECRET: 'dev-only-placeholder-refresh-key-1234',
    OTP_HMAC_SECRET_CURRENT: 'dev-only-placeholder-hmac-secret-32chars',
  };

  it('validates a complete development environment', () => {
    const parsed = validateApiEnv(validDevEnv);
    expect(parsed.API_PORT).toBe(4100);
    expect(parsed.NODE_ENV).toBe('development');
  });

  it('fails when required secrets are missing or too short', () => {
    expect(() =>
      validateApiEnv({
        ...validDevEnv,
        OTP_HMAC_SECRET_CURRENT: 'short',
      }),
    ).toThrow(/Environment validation failed/);
  });

  it('rejects mock providers in production', () => {
    expect(() =>
      validateApiEnv({
        ...validDevEnv,
        NODE_ENV: 'production',
        STORAGE_PROVIDER: 'local-mock',
        SMS_PROVIDER: 'mock',
      }),
    ).toThrow(/Production must not use/);
  });

  it('requires all existing S3-compatible settings when that storage provider is selected', () => {
    expect(() =>
      validateApiEnv({
        ...validDevEnv,
        STORAGE_PROVIDER: 's3-compatible',
      }),
    ).toThrow(/STORAGE_ENDPOINT: STORAGE_ENDPOINT is required/);

    expect(
      validateApiEnv({
        ...validDevEnv,
        STORAGE_PROVIDER: 's3-compatible',
        STORAGE_ENDPOINT: 'https://storage.example.invalid',
        STORAGE_BUCKET: 'private-documents',
        STORAGE_ACCESS_KEY: 'access-key',
        STORAGE_SECRET_KEY: 'secret-key',
      }).STORAGE_BUCKET,
    ).toBe('private-documents');
  });
});
