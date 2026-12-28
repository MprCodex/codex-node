/**
 * Logger — thin, prefix-aware wrapper over pino.
 *
 * Keeps the call shape the codebase has always used (`log.info(message, meta)`)
 * while emitting structured JSON in production and pretty output in dev.
 * The root instance is also handed to Fastify so framework logs share a sink.
 */
import pino, { type Logger as PinoLogger } from 'pino';

export const LOG_LEVELS = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3, TRACE: 4 } as const;

const requested = (process.env.LOG_LEVEL || 'info').toLowerCase();
const level = process.env.NODE_ENV === 'test'
  ? 'silent'
  : ['error', 'warn', 'info', 'debug', 'trace'].includes(requested) ? requested : 'info';

export const rootLogger: PinoLogger = pino({
  level,
  base: undefined,
  ...(process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test'
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: process.stdout.isTTY && process.env.NO_COLOR !== '1',
            translateTime: 'SYS:HH:MM:ss.l',
            ignore: 'pid,hostname',
            messageFormat: '{if module}[{module}] {end}{msg}',
          },
        },
      }
    : {}),
});

export interface Logger {
  error(message: string, meta?: unknown): void;
  warn(message: string, meta?: unknown): void;
  info(message: string, meta?: unknown): void;
  debug(message: string, meta?: unknown): void;
  trace(message: string, meta?: unknown): void;
  /** Info-level line marked with a ✓ — used for startup milestones. */
  success(message: string, meta?: unknown): void;
  child(childPrefix: string): Logger;
}

type Level = 'error' | 'warn' | 'info' | 'debug' | 'trace';

export function createLogger(prefix = ''): Logger {
  const base = prefix ? rootLogger.child({ module: prefix }) : rootLogger;

  const write = (lvl: Level, message: string, meta?: unknown): void => {
    if (meta === undefined || meta === null) base[lvl](message);
    else if (meta instanceof Error) base[lvl]({ err: meta }, message);
    else if (typeof meta === 'object') base[lvl](meta as object, message);
    else base[lvl](`${message} ${String(meta)}`);
  };

  return {
    error: (message, meta) => write('error', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    info: (message, meta) => write('info', message, meta),
    debug: (message, meta) => write('debug', message, meta),
    trace: (message, meta) => write('trace', message, meta),
    success: (message, meta) => write('info', `✓ ${message}`, meta),
    child: (childPrefix) => createLogger(prefix ? `${prefix}:${childPrefix}` : childPrefix),
  };
}

export const logger = createLogger();

// Pre-created loggers for common modules
export const serverLogger = createLogger('Server');
export const dbLogger = createLogger('DB');
export const dockerLogger = createLogger('Docker');
export const socketLogger = createLogger('Socket');
export const authLogger = createLogger('Auth');
export const fileLogger = createLogger('File');
export const containerLogger = createLogger('Container');
export const poolLogger = createLogger('Pool');
export const portLogger = createLogger('Port');
export const projectLogger = createLogger('Project');
export const terminalLogger = createLogger('Terminal');
export const resourceLogger = createLogger('Resource');
