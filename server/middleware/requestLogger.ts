import crypto from 'crypto';
import type { NextFunction, Response } from 'express';
import { logger } from '../lib/logger';
import type { AuthenticatedRequest } from '../types';

const MAX_REQUEST_ID_LENGTH = 128;

interface ErrorLike {
  name?: string;
  message?: string;
  stack?: string;
  type?: string;
}

function sanitizeRequestId(value?: string): string {
  if (!value) return '';
  return value.replaceAll('\r', '').replaceAll('\n', '').trim().slice(0, MAX_REQUEST_ID_LENGTH);
}

function extractRequestId(req: AuthenticatedRequest): string {
  const headerRequestId = sanitizeRequestId(req.header('x-request-id'));
  if (headerRequestId) {
    return headerRequestId;
  }

  const cloudTrace = req.header('x-cloud-trace-context');
  if (cloudTrace) {
    const traceId = sanitizeRequestId(cloudTrace.split('/')[0]);
    if (traceId) {
      return traceId;
    }
  }

  return crypto.randomUUID();
}

export function requestLoggerMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const requestId = extractRequestId(req);
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startNs = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number((Number(process.hrtime.bigint() - startNs) / 1_000_000).toFixed(2));
    const path = req.originalUrl || req.url;
    const entry = {
      event: 'HTTP_REQUEST',
      requestId,
      method: req.method,
      path,
      statusCode: res.statusCode,
      durationMs,
      actorUid: req.user?.uid,
      ip: req.ip
    };
    const msg = `${req.method} ${path} ${res.statusCode} (${durationMs}ms)`;

    if (res.statusCode >= 500) {
      logger.error(entry, msg);
    } else if (res.statusCode >= 400) {
      logger.warn(entry, msg);
    } else {
      logger.info(entry, msg);
    }
  });

  next();
}

export function errorHandlerMiddleware(
  err: unknown,
  req: AuthenticatedRequest,
  res: Response,
  _next: NextFunction
) {
  if (res.headersSent) {
    return _next(err);
  }

  const errorObj: ErrorLike = typeof err === 'object' && err !== null ? (err as ErrorLike) : {};
  const errorMessage =
    err instanceof Error
      ? err.message
      : typeof errorObj.message === 'string'
        ? errorObj.message
        : typeof err === 'string'
          ? err
          : undefined;
  const errorName = err instanceof Error ? err.name : typeof errorObj.name === 'string' ? errorObj.name : undefined;
  const errorStack = err instanceof Error ? err.stack : typeof errorObj.stack === 'string' ? errorObj.stack : undefined;

  if (errorMessage === 'CORS_ORIGIN_NOT_ALLOWED') {
    return res.status(403).json({
      error: 'CORS_FORBIDDEN',
      message: 'Origem não autorizada.'
    });
  }

  if (errorObj.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'PAYLOAD_TOO_LARGE',
      message: 'Corpo da requisição excede o limite de 1 MB.'
    });
  }

  logger.error(
    {
      event: 'UNHANDLED_SERVER_ERROR',
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl || req.url,
      err: {
        name: errorName,
        message: errorMessage,
        stack: process.env.NODE_ENV === 'production' ? undefined : errorStack
      }
    },
    errorMessage || 'Unhandled server error'
  );

  return res.status(500).json({
    error: 'INTERNAL_ERROR',
    requestId: req.requestId,
    message: 'Erro interno inesperado no servidor.'
  });
}
