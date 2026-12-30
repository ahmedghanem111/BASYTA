export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');

export interface SignedUploadResult {
  storageKey: string;
  uploadUrl: string;
  expiresInSeconds: number;
}

export interface StorageProvider {
  createSignedUploadUrl(params: {
    ownerId: string;
    folder: string;
    filename: string;
    contentType: string;
  }): Promise<SignedUploadResult>;

  createSignedReadUrl(storageKey: string): Promise<{ url: string; expiresInSeconds: number }>;
}

/**
 * Local mock private storage provider for development/testing (OD-025).
 * Never exposes public bucket URLs.
 */
export class LocalMockStorageProvider implements StorageProvider {
  async createSignedUploadUrl(params: {
    ownerId: string;
    folder: string;
    filename: string;
    contentType: string;
  }): Promise<SignedUploadResult> {
    const safeName = params.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `private/${params.folder}/${params.ownerId}/${Date.now()}_${safeName}`;
    return {
      storageKey,
      uploadUrl: `https://local-mock-storage.basyta.internal/upload/${encodeURIComponent(storageKey)}`,
      expiresInSeconds: 300,
    };
  }

  async createSignedReadUrl(storageKey: string): Promise<{ url: string; expiresInSeconds: number }> {
    return {
      url: `https://local-mock-storage.basyta.internal/read/${encodeURIComponent(storageKey)}?sig=mock`,
      expiresInSeconds: 120,
    };
  }
}
