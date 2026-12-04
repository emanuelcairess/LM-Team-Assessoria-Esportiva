import pino, { type DestinationStream, type LoggerOptions } from 'pino';

export const REDACT_PATHS: string[] = [
  'password',
  'newPassword',
  'accessPassword',
  'authorization',
  'cpf',
  'token',
  'resetToken',
  'resetLink',
  'req.headers.authorization',
  '*.password',
  '*.newPassword',
  '*.accessPassword',
  '*.authorization',
  '*.cpf',
  '*.token',
  '*.resetToken',
  '*.resetLink'
];

const SEVERITY_MAP: Record<string, string> = {
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
  fatal: 'CRITICAL'
};

export function createLogger(options: LoggerOptions = {}, destination?: DestinationStream) {
  const defaultLevel =
    process.env.LOG_LEVEL ||
    (process.env.NODE_ENV === 'test' || process.env.VITEST ? 'silent' : 'info');

  const mergedOptions: LoggerOptions = {
    level: defaultLevel,
    messageKey: 'message',
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]'
    },
    ...options,
    formatters: {
      level(label: string) {
        return { severity: SEVERITY_MAP[label] || 'INFO' };
      },
      ...options.formatters
    }
  };

  return destination ? pino(mergedOptions, destination) : pino(mergedOptions);
}

export const logger = createLogger();
