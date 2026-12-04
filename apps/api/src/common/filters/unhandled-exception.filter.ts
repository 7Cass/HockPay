import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import type { ErrorResponseDto } from '../dto/error-response.dto';

/**
 * Ultima rede: o que nenhum filtro especifico pegou (TypeError, erro de
 * validacao do Prisma, bug) sai no mesmo envelope do resto da API, com
 * `code` e `requestId`, em vez do `{statusCode, message}` padrao do Nest.
 *
 * Registrado primeiro em `useGlobalFilters`: o Nest consulta os filtros
 * globais do ultimo para o primeiro, entao os especificos (Prisma, dominio,
 * HTTP) continuam tendo precedencia. A mensagem original fica so no log.
 */
@Catch()
export class UnhandledExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(UnhandledExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<{ id?: string; url: string }>();
    const requestId = request.id;

    this.logger.error(
      `Unhandled ${exception instanceof Error ? exception.name : typeof exception}`,
      exception instanceof Error ? exception.stack : String(exception),
      { requestId, path: request.url },
    );

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        timestamp: new Date().toISOString(),
        path: request.url,
        requestId,
      },
    } satisfies ErrorResponseDto);
  }
}
