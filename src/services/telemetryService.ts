export interface TelemetryContext {
  module?: string;
  componentStack?: string;
  source?: string;
}

const MAX_REPORTS_PER_SESSION = 10;
const DEDUP_WINDOW_MS = 30_000;

let sessionReportCount = 0;
let globalTelemetryInitialized = false;
const recentMessageTimestamps = new Map<string, number>();

function extractErrorDetails(error: unknown): {
  message: string;
  name?: string;
  stack?: string;
} {
  if (error instanceof Error) {
    return {
      name: (error.name || 'Error').slice(0, 120),
      message: (error.message || error.name || 'Unknown error').trim().slice(0, 1000) || 'Unknown error',
      stack: error.stack ? error.stack.slice(0, 4000) : undefined
    };
  }

  if (typeof error === 'string') {
    return {
      name: 'Error',
      message: error.trim().slice(0, 1000) || 'Unknown error'
    };
  }

  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    const rawName = typeof record.name === 'string' ? record.name.trim().slice(0, 120) : undefined;
    const rawStack = typeof record.stack === 'string' ? record.stack.slice(0, 4000) : undefined;
    let rawMessage = typeof record.message === 'string' ? record.message.trim() : '';

    if (!rawMessage) {
      try {
        rawMessage = JSON.stringify(error);
      } catch {
        rawMessage = String(error);
      }
    }

    return {
      name: rawName || 'Error',
      message: rawMessage.slice(0, 1000) || 'Unknown error',
      stack: rawStack
    };
  }

  return {
    name: 'Error',
    message: String(error ?? 'Unknown error').trim().slice(0, 1000) || 'Unknown error'
  };
}

export function captureException(error: unknown, context?: TelemetryContext): void {
  try {
    if (sessionReportCount >= MAX_REPORTS_PER_SESSION) {
      return;
    }

    const { message, name, stack } = extractErrorDetails(error);
    const now = Date.now();
    const lastReported = recentMessageTimestamps.get(message);
    if (lastReported !== undefined && now - lastReported < DEDUP_WINDOW_MS) {
      return;
    }

    if (recentMessageTimestamps.size >= 50) {
      for (const [key, ts] of recentMessageTimestamps.entries()) {
        if (now - ts >= DEDUP_WINDOW_MS) {
          recentMessageTimestamps.delete(key);
        }
      }
    }

    recentMessageTimestamps.set(message, now);
    sessionReportCount += 1;

    const module = (context?.module || context?.source)?.trim().slice(0, 100) || undefined;
    const componentStack = context?.componentStack ? context.componentStack.slice(0, 4000) : undefined;
    const url = typeof window !== 'undefined' ? window.location.pathname.slice(0, 500) : undefined;
    const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 300) : undefined;

    if (import.meta.env.PROD) {
      if (typeof fetch === 'function') {
        fetch('/api/telemetry/client-error', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({
            message,
            name,
            stack,
            componentStack,
            module,
            url,
            userAgent
          })
        }).catch(() => {});
      }
    } else {
      console.error('[Telemetry]', {
        name,
        message,
        stack,
        componentStack,
        module,
        source: context?.source,
        url
      });
    }
  } catch {
    // Telemetry capture must never throw
  }
}

export function initGlobalTelemetry(): void {
  if (globalTelemetryInitialized || typeof window === 'undefined') {
    return;
  }
  globalTelemetryInitialized = true;

  window.addEventListener('error', (event: ErrorEvent) => {
    if (!event.error && !event.message) {
      return;
    }
    captureException(event.error ?? event.message, {
      source: 'window.error',
      module: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : 'window.error'
    });
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    captureException(event.reason, {
      source: 'window.unhandledrejection',
      module: 'unhandledrejection'
    });
  });
}
