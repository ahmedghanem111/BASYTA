import { createReadStream } from 'node:fs';
import { chmod, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ReadStream } from 'node:fs';

export const CAPTAIN_IMAGE_STORAGE = Symbol('CAPTAIN_IMAGE_STORAGE');

export interface CaptainImageStorage {
  save(buffer: Buffer, mimeType: string): Promise<string>;
  open(storageKey: string): ReadStream;
  remove(storageKey: string): Promise<void>;
}

export class LocalCaptainImageStorage implements CaptainImageStorage {
  private readonly root: string;

  constructor(root = resolve(process.cwd(), 'var', 'private-captain-applications')) {
    this.root = root;
  }

  async save(buffer: Buffer, mimeType: string): Promise<string> {
    const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/png' ? 'png' : 'webp';
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await chmod(this.root, 0o700);
    const storageKey = `${randomUUID()}.${extension}`;
    await writeFile(join(this.root, storageKey), buffer, { flag: 'wx', mode: 0o600 });
    return storageKey;
  }

  open(storageKey: string): ReadStream {
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(storageKey)) {
      throw new InternalServerErrorException({ code: 'PRIVATE_DOCUMENT_NOT_FOUND' });
    }
    return createReadStream(join(this.root, storageKey));
  }

  async remove(storageKey: string): Promise<void> {
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(storageKey)) return;
    await unlink(join(this.root, storageKey)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

export function createCaptainImageStorage(config: ConfigService): CaptainImageStorage {
  const provider = config.get<string>('STORAGE_PROVIDER', 'local-mock');
  const environment = config.get<string>('NODE_ENV', 'development');
  if (provider === 's3-compatible') {
    throw new Error(
      'STORAGE_PROVIDER=s3-compatible is configured, but the private captain-image S3 adapter is not implemented yet.',
    );
  }
  if (environment !== 'development' && environment !== 'test') {
    throw new Error(
      'Private captain application images require the unavailable S3-compatible storage adapter outside development and test.',
    );
  }
  if (provider !== 'local-mock' && provider !== 'local') {
    throw new Error(
      `Unsupported STORAGE_PROVIDER "${provider}" for private captain application images.`,
    );
  }
  return new LocalCaptainImageStorage();
}
