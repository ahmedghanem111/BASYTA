import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { OrderType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { MapsZonesRepository } from '../maps-zones/maps-zones.repository';
import { MapsZonesService } from '../maps-zones/maps-zones.service';
import { PricingRepository } from './pricing.repository';
import { PricingService } from './pricing.service';

describe('PricingService (Unit)', () => {
  const mockPricingRepo = {} as unknown as jest.Mocked<PricingRepository>;
  const mockMapsRepo = {} as unknown as jest.Mocked<MapsZonesRepository>;
  const mockMapsService = {} as unknown as jest.Mocked<MapsZonesService>;
  const mockAudit = { log: jest.fn() } as unknown as jest.Mocked<AuditService>;

  const service = new PricingService(mockPricingRepo, mockMapsRepo, mockMapsService, mockAudit);

  it('rejects route creation when originPointId equals destinationPointId', async () => {
    await expect(
      service.createRoute('admin-1', {
        areaId: 'area-1',
        originZoneId: 'zone-1',
        originPointId: 'point-1',
        destinationPointId: 'point-1',
        serviceType: OrderType.RIDE,
        fareAmount: 20,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects non-LineString adminRouteGeometry (OD-023)', async () => {
    mockMapsRepo.findAreaById = jest.fn().mockResolvedValue({ id: 'area-1' });
    mockMapsRepo.findZoneById = jest.fn().mockResolvedValue({ id: 'zone-1', areaId: 'area-1' });
    mockMapsRepo.findPointById = jest.fn().mockResolvedValue({ id: 'pt-2', areaId: 'area-1' });

    await expect(
      service.createRoute('admin-1', {
        areaId: 'area-1',
        originZoneId: 'zone-1',
        destinationPointId: 'pt-2',
        serviceType: OrderType.RIDE,
        fareAmount: 20,
        adminRouteGeometry: { type: 'Point', coordinates: [31.25, 30.71] },
      }),
    ).rejects.toThrow(UnprocessableEntityException);
  });
});
