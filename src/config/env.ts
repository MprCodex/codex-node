/**
 * Typed access to the core environment variables.
 *
 * `dotenv` is loaded here, so this module must be the first import of the
 * entrypoint. Feature-specific tunables (container limits, AI models, …) are
 * still read next to the code that uses them — see config/containerConfig.ts.
 */
import 'dotenv/config';

const list = (value: string | undefined): string[] =>
  (value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const int = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** Express-style size strings ("10mb", "512kb") → bytes. */
const bytes = (value: string | undefined, fallback: number): number => {
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i.exec((value || '').trim());
  if (!match) return fallback;
  const unit = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[(match[2] || 'b').toLowerCase() as 'b' | 'kb' | 'mb' | 'gb'];
  return Math.floor(Number(match[1]) * unit);
};

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  PORT: int(process.env.PORT, 3000),
  HOST: process.env.HOST || '0.0.0.0',

  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017',
  MONGODB_DB_NAME: process.env.MONGODB_DB_NAME || 'collaborative-coding',

  JWT_SECRET: process.env.JWT_SECRET || '',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',

  // Fail-closed: wildcard CORS only when *explicitly* enabled (AUDIT-007).
  CORS_ALLOW_ALL: process.env.CORS_ALLOW_ALL === 'true',
  CORS_ALLOWED_ORIGINS: list(process.env.CORS_ALLOWED_ORIGINS),

  BODY_LIMIT_BYTES: bytes(process.env.REQUEST_BODY_LIMIT, 10 * 1024 * 1024),
  ENABLE_REQUEST_LOGGING: process.env.ENABLE_REQUEST_LOGGING === 'true',
  LOG_REQUESTS: process.env.LOG_REQUESTS === 'true',
  LEAK_STACK_TO_CLIENT: process.env.LEAK_STACK_TO_CLIENT === 'true',
  /** Swagger UI at /docs — on outside production unless overridden. */
  ENABLE_API_DOCS: process.env.ENABLE_API_DOCS
    ? process.env.ENABLE_API_DOCS === 'true'
    : process.env.NODE_ENV !== 'production',

  FILE_LOCK_TTL_SECONDS: int(process.env.FILE_LOCK_TTL_SECONDS, 3600),
} as const;

/** Throws at startup rather than at the first login when the secret is missing. */
export function assertRequiredEnv(): void {
  if (!env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not set — refusing to start without a signing secret');
  }
}
