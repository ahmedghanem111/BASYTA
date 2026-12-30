import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit(): Promise<void> {
    try {
      await this.$connect();
      this.logger.log('Connected to PostgreSQL via Prisma');
    } catch (error) {
      this.logger.warn(
        `PostgreSQL connection deferred/unavailable during startup: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async checkDatabaseHealth(): Promise<{
    status: 'up' | 'down';
    postgis: 'available' | 'unavailable' | 'unchecked';
  }> {
    try {
      await this.$queryRaw`SELECT 1`;
      try {
        await this.$queryRaw`SELECT PostGIS_Version()`;
        return { status: 'up', postgis: 'available' };
      } catch {
        return { status: 'up', postgis: 'unavailable' };
      }
    } catch {
      return { status: 'down', postgis: 'unchecked' };
    }
  }
}
