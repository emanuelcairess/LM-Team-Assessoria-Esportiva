import { Router, type Response } from 'express';
import { z } from 'zod';
import { logger } from '../lib/logger';
import type { AuthenticatedRequest } from '../types';
import { formatZodError } from '../validation/schemas';

const clientErrorSchema = z.object({
  message: z.string().trim().min(1, 'Mensagem de erro é obrigatória.').max(1000),
  name: z.string().trim().max(120).optional(),
  stack: z.string().max(4000).optional(),
  componentStack: z.string().max(4000).optional(),
  url: z.string().trim().max(500).optional(),
  module: z.string().trim().max(100).optional(),
  release: z.string().trim().max(64).optional(),
  userAgent: z.string().trim().max(300).optional()
});

export function createTelemetryRoutes(): Router {
  const router = Router();

  router.post('/api/telemetry/client-error', (req: AuthenticatedRequest, res: Response) => {
    const parsed = clientErrorSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'Payload de telemetria inválido.'
      });
    }

    const { message, ...telemetryMeta } = parsed.data;
    logger.error(
      {
        event: 'CLIENT_ERROR',
        requestId: req.requestId,
        ...telemetryMeta
      },
      message
    );

    return res.status(202).json({
      accepted: true,
      requestId: req.requestId
    });
  });

  return router;
}
