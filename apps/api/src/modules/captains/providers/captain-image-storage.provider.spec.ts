import { ConfigService } from '@nestjs/config';
import {
  createCaptainImageStorage,
  LocalCaptainImageStorage,
} from './captain-image-storage.provider';

function createConfig(values: Record<string, string>) {
  return {
    get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback),
  } as unknown as ConfigService;
}

describe('captain application image storage configuration', () => {
  it('uses private local storage in development', () => {
    expect(
      createCaptainImageStorage(
        createConfig({ NODE_ENV: 'development', STORAGE_PROVIDER: 'local-mock' }),
      ),
    ).toBeInstanceOf(LocalCaptainImageStorage);
  });

  it('blocks local private-document storage outside development and tests', () => {
    expect(() =>
      createCaptainImageStorage(
        createConfig({ NODE_ENV: 'production', STORAGE_PROVIDER: 'local-mock' }),
      ),
    ).toThrow(/require the unavailable S3-compatible storage adapter/);
  });

  it('fails explicitly when S3 is requested before its private adapter exists', () => {
    expect(() =>
      createCaptainImageStorage(
        createConfig({ NODE_ENV: 'staging', STORAGE_PROVIDER: 's3-compatible' }),
      ),
    ).toThrow(/private captain-image S3 adapter is not implemented/);
  });
});
