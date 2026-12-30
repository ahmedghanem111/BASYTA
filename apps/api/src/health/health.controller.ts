import { HealthCheckResponse } from '@basyta/shared-types';
import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness probe' })
  getLive(): HealthCheckResponse {
    return {
      status: 'ok',
      service: 'basyta-api',
      environment: this.configService.get<string>('NODE_ENV', 'development'),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe checking PostgreSQL and PostGIS' })
  async getReady(): Promise<HealthCheckResponse> {
    const dbHealth = await this.prisma.checkDatabaseHealth();
    const payload: HealthCheckResponse = {
      status: dbHealth.status === 'up' && dbHealth.postgis === 'available' ? 'ok' : 'degraded',
      service: 'basyta-api',
      environment: this.configService.get<string>('NODE_ENV', 'development'),
      timestamp: new Date().toISOString(),
      database: dbHealth,
    };

    if (dbHealth.status !== 'up') {
      throw new ServiceUnavailableException({
        code: 'DATABASE_UNAVAILABLE',
        messageKey: 'common.errorGeneric',
        ...payload,
      });
    }

    return payload;
  }
}
