import { Writable } from 'node:stream';
import express, { type NextFunction, type Response } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../server/lib/logger';
import { errorHandlerMiddleware, requestLoggerMiddleware } from '../server/middleware/requestLogger';
import { createTelemetryRoutes } from '../server/routes/telemetryRoutes';
import type { AuthenticatedRequest } from '../server/types';

function createMemoryLogStream() {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    }
  });

  return {
    stream,
    readRecords(): Array<Record<string, unknown>> {
      return chunks
        .join('')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    }
  };
}

function createObservabilityTestApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(requestLoggerMiddleware);

  app.get('/api/test/ok', (req: AuthenticatedRequest, res: Response) => {
    res.status(200).json({ ok: true, requestId: req.requestId });
  });

  app.get('/api/test/boom', () => {
    throw new Error('Falha simulada no handler');
  });

  app.get('/api/test/cors-error', (_req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    next(new Error('CORS_ORIGIN_NOT_ALLOWED'));
  });

  app.get('/api/test/payload-too-large', (_req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    next({ type: 'entity.too.large', message: 'request entity too large' });
  });

  app.use(createTelemetryRoutes());
  app.use(errorHandlerMiddleware);

  return app;
}

describe('Observability & Telemetry', () => {
  describe('Structured Logger (server/lib/logger.ts)', () => {
    it('formata logs com severity Google Cloud, messageKey e timestamp ISO', () => {
      const memory = createMemoryLogStream();
      const testLogger = createLogger({ level: 'trace' }, memory.stream);

      testLogger.trace('trace event');
      testLogger.debug('debug event');
      testLogger.info({ module: 'auth' }, 'info event');
      testLogger.warn('warn event');
      testLogger.error('error event');
      testLogger.fatal('fatal event');

      const records = memory.readRecords();
      expect(records).toHaveLength(6);

      expect(records.map((r) => r.severity)).toEqual([
        'DEBUG',
        'DEBUG',
        'INFO',
        'WARNING',
        'ERROR',
        'CRITICAL'
      ]);

      const infoRecord = records[2];
      expect(infoRecord.severity).toBe('INFO');
      expect(infoRecord.message).toBe('info event');
      expect(infoRecord.module).toBe('auth');
      expect(typeof infoRecord.time).toBe('string');
      expect(String(infoRecord.time)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(Number.isNaN(Date.parse(String(infoRecord.time)))).toBe(false);
    });

    it('redige campos sensíveis de topo e aninhados com [REDACTED]', () => {
      const memory = createMemoryLogStream();
      const testLogger = createLogger({ level: 'info' }, memory.stream);

      testLogger.info(
        {
          password: 'plain-password',
          newPassword: 'new-password',
          accessPassword: 'access-password',
          authorization: 'Bearer secret-jwt',
          cpf: '123.456.789-00',
          token: 'opaque-token',
          resetToken: 'reset-token-123',
          resetLink: 'https://lmteam.app/reset?token=abc',
          req: {
            headers: {
              authorization: 'Bearer req-header-jwt'
            }
          },
          nested: {
            password: 'nested-password',
            newPassword: 'nested-new-password',
            accessPassword: 'nested-access-password',
            authorization: 'Bearer nested-jwt',
            cpf: '999.888.777-66',
            token: 'nested-token',
            resetToken: 'nested-reset-token',
            resetLink: 'https://lmteam.app/reset?token=nested'
          },
          safeField: 'visible-value'
        },
        'sensitive payload test'
      );

      const records = memory.readRecords();
      expect(records).toHaveLength(1);
      const record = records[0];

      expect(record.password).toBe('[REDACTED]');
      expect(record.newPassword).toBe('[REDACTED]');
      expect(record.accessPassword).toBe('[REDACTED]');
      expect(record.authorization).toBe('[REDACTED]');
      expect(record.cpf).toBe('[REDACTED]');
      expect(record.token).toBe('[REDACTED]');
      expect(record.resetToken).toBe('[REDACTED]');
      expect(record.resetLink).toBe('[REDACTED]');
      expect((record.req as { headers: { authorization: string } }).headers.authorization).toBe('[REDACTED]');

      const nested = record.nested as Record<string, unknown>;
      expect(nested.password).toBe('[REDACTED]');
      expect(nested.newPassword).toBe('[REDACTED]');
      expect(nested.accessPassword).toBe('[REDACTED]');
      expect(nested.authorization).toBe('[REDACTED]');
      expect(nested.cpf).toBe('[REDACTED]');
      expect(nested.token).toBe('[REDACTED]');
      expect(nested.resetToken).toBe('[REDACTED]');
      expect(nested.resetLink).toBe('[REDACTED]');
      expect(record.safeField).toBe('visible-value');
    });
  });

  describe('HTTP Request Logger, Telemetry Routes & Error Handler', () => {
    const app = createObservabilityTestApp();

    it('ecoa X-Request-Id fornecido, sanitiza comprimento e extrai trace do Cloud Trace', async () => {
      const resCustom = await request(app)
        .get('/api/test/ok')
        .set('x-request-id', '  req-abc-123  ');

      expect(resCustom.status).toBe(200);
      expect(resCustom.headers['x-request-id']).toBe('req-abc-123');
      expect(resCustom.body.requestId).toBe('req-abc-123');

      const longId = 'a'.repeat(200);
      const resLong = await request(app).get('/api/test/ok').set('x-request-id', longId);
      expect(resLong.status).toBe(200);
      expect(resLong.headers['x-request-id']).toHaveLength(128);

      const resTrace = await request(app)
        .get('/api/test/ok')
        .set('x-cloud-trace-context', '105445aa7843bc8bf206b12000100000/1;o=1');

      expect(resTrace.status).toBe(200);
      expect(resTrace.headers['x-request-id']).toBe('105445aa7843bc8bf206b12000100000');
      expect(resTrace.body.requestId).toBe('105445aa7843bc8bf206b12000100000');
    });

    it('gera X-Request-Id UUID automaticamente quando nenhum header é enviado', async () => {
      const res = await request(app).get('/api/test/ok');

      expect(res.status).toBe(200);
      const generatedId = res.headers['x-request-id'];
      expect(generatedId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );
      expect(res.body.requestId).toBe(generatedId);
    });

    it('POST /api/telemetry/client-error retorna 202 { accepted: true, requestId } para payload válido', async () => {
      const res = await request(app)
        .post('/api/telemetry/client-error')
        .set('x-request-id', 'client-err-req-1')
        .send({
          message: 'Cannot read properties of undefined',
          name: 'TypeError',
          stack: 'TypeError: Cannot read properties of undefined\n    at App.tsx:42',
          module: 'WorkoutView',
          url: '/workouts',
          release: '1.0.0',
          userAgent: 'Vitest-Agent/1.0'
        });

      expect(res.status).toBe(202);
      expect(res.body).toEqual({
        accepted: true,
        requestId: 'client-err-req-1'
      });
    });

    it('POST /api/telemetry/client-error retorna 400 BAD_REQUEST para payload vazio ou inválido', async () => {
      const emptyRes = await request(app).post('/api/telemetry/client-error').send({});
      expect(emptyRes.status).toBe(400);
      expect(emptyRes.body.error).toBe('BAD_REQUEST');
      expect(typeof emptyRes.body.message).toBe('string');

      const blankRes = await request(app)
        .post('/api/telemetry/client-error')
        .send({ message: '   ' });
      expect(blankRes.status).toBe(400);
      expect(blankRes.body.error).toBe('BAD_REQUEST');
    });

    it('retorna 500 INTERNAL_ERROR com requestId para erros não tratados e preserva erros CORS/Payload', async () => {
      const boomRes = await request(app)
        .get('/api/test/boom')
        .set('x-request-id', 'boom-req-500');

      expect(boomRes.status).toBe(500);
      expect(boomRes.body).toEqual({
        error: 'INTERNAL_ERROR',
        requestId: 'boom-req-500',
        message: 'Erro interno inesperado no servidor.'
      });

      const corsRes = await request(app).get('/api/test/cors-error');
      expect(corsRes.status).toBe(403);
      expect(corsRes.body).toEqual({
        error: 'CORS_FORBIDDEN',
        message: 'Origem não autorizada.'
      });

      const tooLargeRes = await request(app).get('/api/test/payload-too-large');
      expect(tooLargeRes.status).toBe(413);
      expect(tooLargeRes.body).toEqual({
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Corpo da requisição excede o limite de 1 MB.'
      });
    });
  });
});
