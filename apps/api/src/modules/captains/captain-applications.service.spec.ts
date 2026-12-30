import { BadRequestException, ConflictException } from '@nestjs/common';
import { CaptainDocType } from '@prisma/client';
import { CaptainApplicationsRepository } from './captain-applications.repository';
import {
  CaptainApplicationsService,
  detectCaptainImageMimeType,
  MAX_CAPTAIN_APPLICATION_IMAGE_BYTES,
} from './captain-applications.service';
import { CaptainImageStorage } from './providers/captain-image-storage.provider';

describe('CaptainApplicationsService', () => {
  const repo = {
    submit: jest.fn(),
    getPhone: jest.fn(),
    getMine: jest.fn(),
    upsertDocument: jest.fn(),
    list: jest.fn(),
    decide: jest.fn(),
    findDocument: jest.fn(),
  } as unknown as jest.Mocked<CaptainApplicationsRepository>;
  const storage = {
    save: jest.fn(),
    open: jest.fn(),
    remove: jest.fn(),
  } as unknown as jest.Mocked<CaptainImageStorage>;
  const service = new CaptainApplicationsService(repo, storage);

  beforeEach(() => jest.clearAllMocks());

  it('requires a valid verified phone before accepting an application', async () => {
    repo.getPhone.mockResolvedValueOnce({ phone: null } as never);
    await expect(
      service.submit('captain-1', {
        fullName: 'Captain',
        nationalId: '29801011234567',
        vehicleType: 'MOTORCYCLE' as never,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(repo.submit).not.toHaveBeenCalled();
  });

  it('normalizes a phone filter before querying the admin application list', async () => {
    repo.list.mockResolvedValueOnce({ items: [], total: 0, page: 1, limit: 20 } as never);

    await service.listForAdmin({ page: 1, limit: 20, phone: '010 1234 5678' });

    expect(repo.list).toHaveBeenCalledWith(1, 20, undefined, '+201012345678');
  });

  it('rejects invalid phone filters instead of returning misleading results', async () => {
    await expect(service.listForAdmin({ page: 1, limit: 20, phone: 'abc' })).rejects.toThrow(
      BadRequestException,
    );
    expect(repo.list).not.toHaveBeenCalled();
  });

  it('accepts short partial phone searches', async () => {
    repo.list.mockResolvedValueOnce({ items: [], total: 0, page: 1, limit: 20 } as never);

    await service.listForAdmin({ page: 1, limit: 20, phone: '01' });

    expect(repo.list).toHaveBeenCalledWith(1, 20, undefined, '01');
  });

  it('detects only supported image signatures', () => {
    expect(detectCaptainImageMimeType(Buffer.from([0xff, 0xd8, 0xff, 0x00]))).toBe('image/jpeg');
    expect(
      detectCaptainImageMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe('image/png');
    expect(detectCaptainImageMimeType(Buffer.from('RIFF0000WEBP'))).toBe('image/webp');
    expect(detectCaptainImageMimeType(Buffer.from('<svg></svg>'))).toBeNull();
  });

  it('rejects spoofed image MIME types before writing anything', async () => {
    await expect(
      service.uploadDocument('captain-1', CaptainDocType.NATIONAL_ID_FRONT, {
        buffer: Buffer.from('<svg></svg>'),
        size: 11,
        mimetype: 'image/jpeg',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('enforces image size before storage writes', async () => {
    await expect(
      service.uploadDocument('captain-1', CaptainDocType.NATIONAL_ID_FRONT, {
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        size: MAX_CAPTAIN_APPLICATION_IMAGE_BYTES + 1,
        mimetype: 'image/jpeg',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('maps a database National ID uniqueness violation to a value-free conflict', async () => {
    repo.getPhone.mockResolvedValueOnce({ phone: '+201012345678' } as never);
    repo.submit.mockRejectedValueOnce({ code: 'P2002' });
    await expect(
      service.submit('captain-2', {
        fullName: 'Captain',
        nationalId: '29801011234567',
        vehicleType: 'MOTORCYCLE' as never,
      }),
    ).rejects.toThrow(ConflictException);
    expect(repo.submit).toHaveBeenCalledWith(
      'captain-2',
      'Captain',
      '29801011234567',
      'MOTORCYCLE',
    );
  });

  it('does not disclose storage keys in application document metadata', async () => {
    repo.getMine.mockResolvedValueOnce({
      userId: 'captain-1',
      status: 'PENDING',
    } as never);
    storage.save.mockResolvedValueOnce('opaque-key.jpg');
    repo.upsertDocument.mockResolvedValueOnce({
      document: {
        docType: CaptainDocType.NATIONAL_ID_FRONT,
        mimeType: 'image/jpeg',
        sizeBytes: 4,
        storageKey: 'opaque-key.jpg',
      },
      previousStorageKey: null,
    } as never);

    const result = await service.uploadDocument('captain-1', CaptainDocType.NATIONAL_ID_FRONT, {
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
      size: 4,
      mimetype: 'image/jpeg',
    });

    expect(result).toEqual({
      docType: CaptainDocType.NATIONAL_ID_FRONT,
      mimeType: 'image/jpeg',
      sizeBytes: 4,
    });
    expect(result).not.toHaveProperty('storageKey');
  });
});
