/**
 * Centralized error / 404 / request-log handling for the Fastify instance.
 * Response shape is kept identical to the Express backend:
 *   { error, code, details? }      (+ `errors[]` for schema validation failures)
 */
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../config/env';
import { isOperationalError, normalizeError, RateLimitError } from '../utils/errors';
import { createLogger } from '../utils/logger';

const log = createLogger('Error');
const httpLog = createLogger('HTTP');

const pathOf = (request: FastifyRequest): string => request.url.split('?')[0] ?? request.url;

export function errorHandler(err: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  // Schema validation failure — mirror express-validator's `errors` array so
  // existing clients keep working, and add `error` so they get a real message.
  if (err.validation) {
    const errors = err.validation.map((issue) => ({
      type: 'field',
      msg: issue.message || 'Invalid value',
      path:
        issue.instancePath.replace(/^\//, '').replace(/\//g, '.') ||
        String((issue.params as { missingProperty?: string })?.missingProperty ?? ''),
      location: err.validationContext,
    }));
    const first = errors[0];
    return reply.code(400).send({
      error: first ? `Validation failed: ${first.path} ${first.msg}`.replace(/\s+/g, ' ') : 'Validation failed',
      code: 'VALIDATION_ERROR',
      errors,
    });
  }

  const error = normalizeError(err);
  const logData = {
    message: error.message,
    code: error.code,
    statusCode: error.statusCode,
    path: pathOf(request),
    method: request.method,
    userId: request.user?.userId,
    ip: request.ip,
  };

  if (!isOperationalError(err) && error.statusCode >= 500) {
    log.error('Unexpected error', { ...logData, stack: err.stack });
  } else if (error.statusCode >= 500) {
    log.error('Server error', logData);
  } else if (env.NODE_ENV === 'development') {
    log.warn('Client error', logData);
  }

  const response: Record<string, unknown> = {
    error: error.message,
    code: error.code,
    ...(error.details && { details: error.details }),
  };

  if (error instanceof RateLimitError) response.retryAfter = error.retryAfter;

  // AUDIT-023: stacks only with an explicit opt-in, never by default.
  if (env.NODE_ENV === 'development' && env.LEAK_STACK_TO_CLIENT && err.stack) {
    response.stack = err.stack;
  }

  if (error.retryAfter) reply.header('Retry-After', String(error.retryAfter));
  return reply.code(error.statusCode).send(response);
}

export function notFoundHandler(request: FastifyRequest, reply: FastifyReply) {
  return reply.code(404).send({ error: 'Not found', code: 'ROUTE_NOT_FOUND', path: pathOf(request) });
}

/** Logs 4xx/5xx always, everything when LOG_REQUESTS=true. */
export function registerRequestLogger(app: FastifyInstance): void {
  app.addHook('onResponse', async (request, reply) => {
    const logData = {
      method: request.method,
      path: pathOf(request),
      statusCode: reply.statusCode,
      duration: `${Math.round(reply.elapsedTime)}ms`,
      userId: request.user?.userId,
      ip: request.ip,
    };
    if (reply.statusCode >= 400) httpLog.warn('request', logData);
    else if (env.LOG_REQUESTS) httpLog.info('request', logData);
  });
}
