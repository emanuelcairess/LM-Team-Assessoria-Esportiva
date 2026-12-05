import express, { type Request, type Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import path from 'path';
import {
  IS_PROD,
  IS_TEST,
  adminAuth,
  adminDb,
  callIdentityToolkit,
  demoStore
} from './lib/firebaseAdmin';
import { logger } from './lib/logger';
import { createFirestoreHelpers, getAllowedCorsOrigins } from './lib/helpers';
import { createAuthMiddleware } from './middleware/auth';
import { errorHandlerMiddleware, requestLoggerMiddleware } from './middleware/requestLogger';
import { createAuthRoutes } from './routes/authRoutes';
import { createUserRoutes } from './routes/userRoutes';
import { createPrescriptionRoutes } from './routes/prescriptionRoutes';
import { createAdminRoutes } from './routes/adminRoutes';
import { createTelemetryRoutes } from './routes/telemetryRoutes';
import { createLgpdRoutes } from './routes/lgpdRoutes';
import { demoLookupSchema, formatZodError } from './validation/schemas';
import type { AuthenticatedRequest, ServerDependencies } from './types';

export function createExpressApp(deps: ServerDependencies = {}) {
  const db = deps.db || adminDb;
  const authService = deps.auth || adminAuth;
  const identityToolkitFn = deps.identityToolkit || callIdentityToolkit;

  const app = express();

  // Behind Cloud Run / reverse proxy
  app.set('trust proxy', 1);

  // Security headers
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false
    })
  );

  // Strict CORS policy
  const allowedOrigins = getAllowedCorsOrigins();
  app.use(
    cors({
      origin(origin, callback) {
        // Same-origin requests, server-to-server, and health checks have no Origin header
        if (!origin) return callback(null, true);
        if (allowedOrigins.length === 0 && !IS_PROD) return callback(null, true);
        if (allowedOrigins.includes(origin.replace(/\/+$/, ''))) {
          return callback(null, true);
        }
        return callback(new Error('CORS_ORIGIN_NOT_ALLOWED'));
      },
      credentials: true
    })
  );

  // Body parser with strict size cap
  app.use(express.json({ limit: '1mb' }));

  // Structured HTTP request logger + requestId correlation
  app.use(requestLoggerMiddleware);

  // Rate limiters (skipped only in automated unit tests)
  if (!IS_TEST) {
    const apiLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'RATE_LIMITED', message: 'Muitas requisições. Tente novamente em alguns minutos.' }
    });
    const authPublicLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 20,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'RATE_LIMITED', message: 'Muitas tentativas. Aguarde antes de tentar novamente.' }
    });
    const telemetryLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'RATE_LIMITED', message: 'Limite de envio de telemetria atingido.' }
    });
    app.use('/api', apiLimiter);
    app.use('/api/auth/request-password-reset', authPublicLimiter);
    app.use('/api/auth/verify-reset-token', authPublicLimiter);
    app.use('/api/auth/reset-password-with-token', authPublicLimiter);
    app.use('/api/telemetry/client-error', telemetryLimiter);
  }

  // Public health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'LM Team Backend Authorization Engine',
      environment: process.env.NODE_ENV || 'development',
      timestamp: new Date().toISOString()
    });
  });

  // Isolated demo routes (only in test or explicit non-prod opt-in)
  if (!IS_PROD && (IS_TEST || process.env.ENABLE_DEMO_ROUTES === 'true')) {
    app.get('/api/demo/athletes', (_req: Request, res: Response) => {
      res.json({ success: true, isDemo: true, athletes: Array.from(demoStore.athletes.values()) });
    });

    app.get('/api/demo/prescribers', (_req: Request, res: Response) => {
      res.json({ success: true, isDemo: true, prescribers: Array.from(demoStore.prescribers.values()) });
    });

    app.post('/api/demo/lookup-identifier', (req: Request, res: Response) => {
      const parsed = demoLookupSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: formatZodError(parsed.error) || 'Identificador obrigatório.'
        });
      }
      const cleanInput = parsed.data.identifier;
      const cleanPhone = cleanInput.replace(/\D/g, '');

      const matchedAthlete = Array.from(demoStore.athletes.values()).find((a) => {
        const docPhoneClean = (a.phone || '').replace(/\D/g, '');
        if (
          cleanPhone &&
          (docPhoneClean === cleanPhone || (cleanPhone.length >= 8 && docPhoneClean.endsWith(cleanPhone.slice(-8))))
        ) {
          return true;
        }
        if (a.email && a.email.toLowerCase() === cleanInput.toLowerCase()) return true;
        if (a.id && a.id.toLowerCase() === cleanInput.toLowerCase()) return true;
        return false;
      });

      if (matchedAthlete) {
        return res.json({
          success: true,
          isDemo: true,
          exists: true,
          type: 'athlete',
          email: matchedAthlete.email,
          name: matchedAthlete.name,
          status: matchedAthlete.status
        });
      }

      const matchedPrescriber = Array.from(demoStore.prescribers.values()).find((p) => {
        if (p.email && p.email.toLowerCase() === cleanInput.toLowerCase()) return true;
        const pPhoneClean = (p.phone || '').replace(/\D/g, '');
        if (
          cleanPhone &&
          (pPhoneClean === cleanPhone || (cleanPhone.length >= 8 && pPhoneClean.endsWith(cleanPhone.slice(-8))))
        ) {
          return true;
        }
        return false;
      });

      if (matchedPrescriber) {
        return res.json({
          success: true,
          isDemo: true,
          exists: true,
          type: 'prescriber',
          email: matchedPrescriber.email,
          name: matchedPrescriber.name,
          role: matchedPrescriber.roleType,
          status: matchedPrescriber.status
        });
      }

      return res.status(404).json({
        error: 'NOT_FOUND',
        isDemo: true,
        message: 'Identificador não encontrado na base de demonstração.'
      });
    });
  }

  const helpers = createFirestoreHelpers(db);
  const authenticateUser = createAuthMiddleware(db, authService);

  app.use(createTelemetryRoutes());
  app.use(createAuthRoutes({ db, authService, identityToolkitFn, authenticateUser, helpers }));
  app.use(createUserRoutes({ db, authenticateUser, helpers }));
  app.use(createPrescriptionRoutes({ db, authenticateUser, helpers }));
  app.use(createAdminRoutes({ db, authService, authenticateUser, helpers }));
  app.use(createLgpdRoutes({ db, authService, storage: deps.storage, authenticateUser, helpers }));

  // Explicit JSON 404 for unknown /api/* routes so SPA fallback never serves 200 HTML
  app.use('/api', (req: AuthenticatedRequest, res: Response) => {
    return res.status(404).json({
      error: 'NOT_FOUND',
      requestId: req.requestId,
      message: 'Endpoint de API não encontrado.'
    });
  });

  // Centralized error handler (CORS, payload cap, structured 5xx logging)
  app.use(errorHandlerMiddleware);

  return app;
}

export async function startServer() {
  const app = createExpressApp();
  const PORT = Number(process.env.PORT) || 3000;

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true'
      },
      appType: 'spa'
    });
    app.use(vite.middlewares);
    logger.info('Vite dev middleware attached successfully.');
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(
      express.static(distPath, {
        maxAge: '1y',
        immutable: true,
        index: false
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info({ port: PORT, env: process.env.NODE_ENV || 'development' }, 'LM Team Server started');
  });

  // Graceful shutdown for Google Cloud Run
  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutdown signal received, closing HTTP server');
    server.close(() => {
      logger.info('HTTP server closed gracefully');
      process.exit(0);
    });
    setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return app;
}
