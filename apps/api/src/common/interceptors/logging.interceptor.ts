import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Response } from 'express';
import { Observable, tap } from 'rxjs';
import { RequestWithCorrelation } from '../middleware/correlation-id.middleware';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const httpCtx = context.switchToHttp();
    const request = httpCtx.getRequest<RequestWithCorrelation>();
    const response = httpCtx.getResponse<Response>();
    const startMs = Date.now();

    return next.handle().pipe(
      tap(() => {
        const durationMs = Date.now() - startMs;
        // Structured JSON log; intentionally excludes headers, tokens, passwords, and OTPs.
        this.logger.log(
          JSON.stringify({
            event: 'http_request',
            requestId: request.correlationId ?? 'unknown',
            method: request.method,
            path: request.url,
            statusCode: response.statusCode,
            durationMs,
          }),
        );
      }),
    );
  }
}
