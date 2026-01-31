/**
 * Custom Error Classes
 * Provides structured error handling with proper HTTP status codes
 */

/**
 * Base application error class
 */
class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = null) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true; // Distinguishes from programming errors
    
    Error.captureStackTrace(this, this.constructor);
  }

  toJSON() {
    return {
      error: this.message,
      code: this.code,
      statusCode: this.statusCode,
      ...(this.details && { details: this.details })
    };
  }
}

/**
 * Validation error (400)
 */
class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

/**
 * Authentication error (401)
 */
class AuthenticationError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, 401, 'AUTHENTICATION_ERROR');
  }
}

/**
 * Authorization/Permission error (403)
 */
class ForbiddenError extends AppError {
  constructor(message = 'Access denied') {
    super(message, 403, 'FORBIDDEN');
  }
}

/**
 * Resource not found error (404)
 */
class NotFoundError extends AppError {
  constructor(resource = 'Resource', identifier = null) {
    const message = identifier 
      ? `${resource} not found: ${identifier}`
      : `${resource} not found`;
    super(message, 404, 'NOT_FOUND', { resource, identifier });
  }
}

/**
 * Conflict error (409)
 */
class ConflictError extends AppError {
  constructor(message = 'Resource conflict') {
    super(message, 409, 'CONFLICT');
  }
}

/**
 * File/Resource locked error (423)
 */
class LockedError extends AppError {
  constructor(resource = 'Resource', lockedBy = null) {
    const message = lockedBy 
      ? `${resource} is locked by another user`
      : `${resource} is locked`;
    super(message, 423, 'LOCKED', { resource, lockedBy });
  }
}

/**
 * Payload too large error (413)
 */
class PayloadTooLargeError extends AppError {
  constructor(maxSize, actualSize = null) {
    const message = actualSize
      ? `Payload too large: ${actualSize} bytes exceeds limit of ${maxSize} bytes`
      : `Payload exceeds maximum size of ${maxSize} bytes`;
    super(message, 413, 'PAYLOAD_TOO_LARGE', { maxSize, actualSize });
  }
}

/**
 * Rate limit exceeded error (429)
 */
class RateLimitError extends AppError {
  constructor(retryAfter = null) {
    super('Too many requests', 429, 'RATE_LIMIT_EXCEEDED', { retryAfter });
    this.retryAfter = retryAfter;
  }
}

/**
 * External service error (502)
 */
class ExternalServiceError extends AppError {
  constructor(service, originalError = null) {
    super(`External service error: ${service}`, 502, 'EXTERNAL_SERVICE_ERROR', {
      service,
      originalMessage: originalError?.message
    });
    this.originalError = originalError;
  }
}

/**
 * Service unavailable error (503)
 */
class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable', retryAfter = null) {
    super(message, 503, 'SERVICE_UNAVAILABLE', { retryAfter });
    this.retryAfter = retryAfter;
  }
}

/**
 * Container-specific errors
 */
class ContainerError extends AppError {
  constructor(message, containerId = null, projectId = null) {
    super(message, 500, 'CONTAINER_ERROR', { containerId, projectId });
  }
}

class ContainerNotFoundError extends AppError {
  constructor(containerId = null, projectId = null) {
    super('Container not found', 404, 'CONTAINER_NOT_FOUND', { containerId, projectId });
  }
}

class NoAvailableContainerError extends AppError {
  constructor(containerType) {
    super(`No available containers of type: ${containerType}`, 503, 'NO_AVAILABLE_CONTAINER', { containerType });
  }
}

/**
 * Database errors
 */
class DatabaseError extends AppError {
  constructor(message = 'Database operation failed', originalError = null) {
    super(message, 500, 'DATABASE_ERROR', {
      originalMessage: originalError?.message
    });
    this.originalError = originalError;
  }
}

/**
 * File system errors
 */
class FileSystemError extends AppError {
  constructor(message, path = null, originalError = null) {
    super(message, 500, 'FILESYSTEM_ERROR', {
      path,
      originalMessage: originalError?.message
    });
    this.originalError = originalError;
  }
}

class PathTraversalError extends AppError {
  constructor(path = null) {
    super('Invalid file path: access denied', 403, 'PATH_TRAVERSAL', { path });
  }
}

/**
 * Check if error is operational (expected) vs programming error
 */
function isOperationalError(error) {
  return error instanceof AppError && error.isOperational;
}

/**
 * Wrap async route handlers to catch errors
 */
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * Convert common errors to AppError
 */
function normalizeError(error) {
  if (error instanceof AppError) {
    return error;
  }

  // MongoDB duplicate key error
  if (error.code === 11000) {
    return new ConflictError('Duplicate entry: resource already exists');
  }

  // MongoDB validation error
  if (error.name === 'ValidationError') {
    return new ValidationError(error.message);
  }

  // JWT errors
  if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
    return new AuthenticationError('Invalid or expired token');
  }

  // File system errors
  if (error.code === 'ENOENT') {
    return new NotFoundError('File or directory');
  }
  if (error.code === 'EACCES') {
    return new ForbiddenError('Permission denied');
  }
  if (error.code === 'ENOSPC') {
    return new ServiceUnavailableError('No space left on device');
  }

  // Default to internal error
  return new AppError(
    process.env.NODE_ENV === 'production' ? 'Internal server error' : error.message,
    500,
    'INTERNAL_ERROR'
  );
}

module.exports = {
  AppError,
  ValidationError,
  AuthenticationError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  LockedError,
  PayloadTooLargeError,
  RateLimitError,
  ExternalServiceError,
  ServiceUnavailableError,
  ContainerError,
  ContainerNotFoundError,
  NoAvailableContainerError,
  DatabaseError,
  FileSystemError,
  PathTraversalError,
  isOperationalError,
  asyncHandler,
  normalizeError
};
