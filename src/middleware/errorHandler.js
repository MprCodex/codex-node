const { AppError, isOperationalError, normalizeError } = require('../utils/errors');
const { createLogger } = require('../utils/logger');

const log = createLogger('Error');

/**
 * Centralized error handler middleware
 * Provides consistent error responses and logging
 */
const errorHandler = (err, req, res, next) => {
  // Normalize error to AppError
  const error = normalizeError(err);
  
  // Log error details
  const logData = {
    message: error.message,
    code: error.code,
    statusCode: error.statusCode,
    path: req.path,
    method: req.method,
    userId: req.user?.userId,
    ip: req.ip,
    timestamp: new Date().toISOString()
  };

  // Log stack trace for non-operational errors
  if (!isOperationalError(err)) {
    logData.stack = err.stack;
    log.error(`Unexpected error: ${JSON.stringify(logData)}`);
  } else if (error.statusCode >= 500) {
    log.error(`Server error: ${JSON.stringify(logData)}`);
  } else if (process.env.NODE_ENV === 'development') {
    log.warn(`Client error: ${JSON.stringify(logData)}`);
  }

  // Send response
  const response = {
    error: error.message,
    code: error.code,
    ...(error.details && { details: error.details })
  };

  // Include stack trace ONLY when explicitly opted in.
  // AUDIT-023: previous default leaked stacks in development, but the .env
  // doesn't set NODE_ENV → undefined → development → leak by default.
  // Now requires both: dev mode AND `LEAK_STACK_TO_CLIENT=true`.
  if (
    process.env.NODE_ENV === 'development' &&
    process.env.LEAK_STACK_TO_CLIENT === 'true' &&
    err.stack
  ) {
    response.stack = err.stack;
  }

  // Set retry-after header if applicable
  if (error.retryAfter) {
    res.set('Retry-After', error.retryAfter);
  }

  res.status(error.statusCode).json(response);
};

/**
 * 404 handler for undefined routes
 */
const notFoundHandler = (req, res, next) => {
  res.status(404).json({
    error: 'Not found',
    code: 'ROUTE_NOT_FOUND',
    path: req.path
  });
};

/**
 * Request logger middleware
 */
const requestLogger = (req, res, next) => {
  const start = Date.now();
  
  res.on('finish', () => {
    const duration = Date.now() - start;
    const logLevel = res.statusCode >= 400 ? 'warn' : 'info';
    
    const logData = {
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      duration: `${duration}ms`,
      userId: req.user?.userId,
      ip: req.ip
    };

    if (process.env.NODE_ENV !== 'test') {
      if (logLevel === 'warn') {
        log.warn(JSON.stringify(logData));
      } else if (process.env.LOG_REQUESTS === 'true') {
        log.info(JSON.stringify(logData));
      }
    }
  });

  next();
};

module.exports = { 
  errorHandler, 
  notFoundHandler,
  requestLogger 
};