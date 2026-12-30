import { ApiErrorEnvelope } from '@basyta/shared-types';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Response } from 'express';
import { RequestWithCorrelation } from '../middleware/correlation-id.middleware';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithCorrelation>();

    const statusCode =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    let code = 'INTERNAL_SERVER_ERROR';
    let messageKey = 'common.errorGeneric';

    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>;
        code = typeof record.code === 'string' ? record.code : HttpStatus[statusCode] ?? 'HTTP_ERROR';
        messageKey =
          typeof record.messageKey === 'string' ? record.messageKey : 'common.errorGeneric';
      } else {
        code = HttpStatus[statusCode] ?? 'HTTP_ERROR';
      }
    }

    const requestId = request.correlationId ?? 'unknown';

    if (statusCode >= 500) {
      this.logger.error(
        JSON.stringify({
          event: 'unhandled_exception',
          requestId,
          method: request.method,
          path: request.url,
          statusCode,
          errorName: exception instanceof Error ? exception.name : 'UnknownError',
        }),
      );
    }

    const envelope: ApiErrorEnvelope = {
      statusCode,
      code,
      messageKey,
      timestamp: new Date().toISOString(),
      requestId,
    };

    response.status(statusCode).json(envelope);
  }
}
