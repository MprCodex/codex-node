/**
 * Custom error classes — structured errors with HTTP status codes.
 * Thrown from routes/services and rendered by plugins/errorHandler.ts.
 */

export type ErrorDetails = Record<string, unknown> | null;

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: ErrorDetails;
  /** Distinguishes expected failures from programming errors. */
  readonly isOperational = true;
  retryAfter?: number | null;
  originalError?: unknown;

  constructor(message: string, statusCode = 500, code = 'INTERNAL_ERROR', details: ErrorDetails = null) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }

  toJSON(): Record<string, unknown> {
    return {
      error: this.message,
      code: this.code,
      statusCode: this.statusCode,
      ...(this.details && { details: this.details }),
    };
  }
}

const messageOf = (error: unknown): string | undefined =>
  error instanceof Error ? error.message : undefined;

export class ValidationError extends AppError {
  constructor(message: string, details: ErrorDetails = null) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, 401, 'AUTHENTICATION_ERROR');
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Access denied') {
    super(message, 403, 'FORBIDDEN');
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource', identifier: string | null = null) {
    super(identifier ? `${resource} not found: ${identifier}` : `${resource} not found`, 404, 'NOT_FOUND', {
      resource,
      identifier,
    });
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict') {
    super(message, 409, 'CONFLICT');
  }
}

export class LockedError extends AppError {
  constructor(resource = 'Resource', lockedBy: string | null = null) {
    super(lockedBy ? `${resource} is locked by another user` : `${resource} is locked`, 423, 'LOCKED', {
      resource,
      lockedBy,
    });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(maxSize: number, actualSize: number | null = null) {
    super(
      actualSize
        ? `Payload too large: ${actualSize} bytes exceeds limit of ${maxSize} bytes`
        : `Payload exceeds maximum size of ${maxSize} bytes`,
      413,
      'PAYLOAD_TOO_LARGE',
      { maxSize, actualSize },
    );
  }
}

export class RateLimitError extends AppError {
  constructor(retryAfter: number | null = null) {
    super('Too many requests', 429, 'RATE_LIMIT_EXCEEDED', { retryAfter });
    this.retryAfter = retryAfter;
  }
}

export class ExternalServiceError extends AppError {
  constructor(service: string, originalError: unknown = null) {
    super(`External service error: ${service}`, 502, 'EXTERNAL_SERVICE_ERROR', {
      service,
      originalMessage: messageOf(originalError),
    });
    this.originalError = originalError;
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable', retryAfter: number | null = null) {
    super(message, 503, 'SERVICE_UNAVAILABLE', { retryAfter });
    this.retryAfter = retryAfter;
  }
}

export class ContainerError extends AppError {
  constructor(message: string, containerId: string | null = null, projectId: string | null = null) {
    super(message, 500, 'CONTAINER_ERROR', { containerId, projectId });
  }
}

export class ContainerNotFoundError extends AppError {
  constructor(containerId: string | null = null, projectId: string | null = null) {
    super('Container not found', 404, 'CONTAINER_NOT_FOUND', { containerId, projectId });
  }
}

export class NoAvailableContainerError extends AppError {
  constructor(containerType: string) {
    super(`No available containers of type: ${containerType}`, 503, 'NO_AVAILABLE_CONTAINER', { containerType });
  }
}

export class DatabaseError extends AppError {
  constructor(message = 'Database operation failed', originalError: unknown = null) {
    super(message, 500, 'DATABASE_ERROR', { originalMessage: messageOf(originalError) });
    this.originalError = originalError;
  }
}

export class FileSystemError extends AppError {
  constructor(message: string, path: string | null = null, originalError: unknown = null) {
    super(message, 500, 'FILESYSTEM_ERROR', { path, originalMessage: messageOf(originalError) });
    this.originalError = originalError;
  }
}

export class PathTraversalError extends AppError {
  constructor(path: string | null = null) {
    super('Invalid file path: access denied', 403, 'PATH_TRAVERSAL', { path });
  }
}

/** Expected (operational) failure vs programming error. */
export function isOperationalError(error: unknown): error is AppError {
  return error instanceof AppError && error.isOperational;
}

/** Narrow an unknown `catch` value to its message. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface ErrorLike {
  name?: string;
  message?: string;
  code?: string | number;
  statusCode?: number;
}

/** Convert common library errors (Mongo, JWT, fs, Fastify) to AppError. */
export function normalizeError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const err = (error && typeof error === 'object' ? error : { message: String(error) }) as ErrorLike;

  if (err.code === 11000) return new ConflictError('Duplicate entry: resource already exists');
  if (err.name === 'ValidationError') return new ValidationError(err.message || 'Validation failed');
  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    return new AuthenticationError('Invalid or expired token');
  }
  if (err.code === 'ENOENT') return new NotFoundError('File or directory');
  if (err.code === 'EACCES') return new ForbiddenError('Permission denied');
  if (err.code === 'ENOSPC') return new ServiceUnavailableError('No space left on device');

  // Framework-level client errors (malformed JSON, unsupported media type, …)
  if (typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500) {
    return new AppError(err.message || 'Bad request', err.statusCode, typeof err.code === 'string' ? err.code : 'BAD_REQUEST');
  }

  return new AppError(
    process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message || 'Internal server error',
    500,
    'INTERNAL_ERROR',
  );
}
