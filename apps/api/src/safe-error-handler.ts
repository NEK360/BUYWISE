import { STATUS_CODES } from 'node:http';
import { LogController } from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SearchValidationError } from './search/normalize.js';
import { SearchPipelineError } from './search/types.js';
import { VisionValidationError } from './search/vision.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const SAFE_ROUTE_PATTERN = /^\/[A-Za-z0-9_:/.*{}-]{0,119}$/u;

/** Suppress raw request lifecycle logs and replace Fastify's URL-bearing warning path. */
export class SafeFastifyLogController extends LogController {
  constructor() {
    super({ disableRequestLogging: true });
  }

  headersAlreadySent(_error: Error, request: FastifyRequest, reply: FastifyReply): void {
    const { method, route } = safeRequestSerializer(request);
    reply.log.warn({ method, route, statusCode: reply.statusCode }, 'Reply already sent before headers could be written');
  }
}

/** Return only a fixed class label; do not inspect name, message, stack, cause, or own properties. */
export function safeErrorType(error: unknown): string {
  try {
    if (error instanceof SearchPipelineError) return 'search_pipeline_error';
    if (error instanceof SearchValidationError) return 'search_validation_error';
    if (error instanceof VisionValidationError) return 'vision_validation_error';
    return error instanceof Error ? 'error' : 'unknown_error';
  } catch {
    return 'unknown_error';
  }
}

/** Pino/Fastify `err` serializer: only the fixed class survives, including nested/cause errors. */
export function safeErrorSerializer(error: unknown): { type: string; message: string; stack: string } {
  return {
    type: safeErrorType(error),
    message: '[redacted]',
    stack: '[redacted]',
  };
}

/** Pino/Fastify `req` serializer: omit URL, query, params, body, headers, and request-supplied IDs. */
export function safeRequestSerializer(request: unknown): { method: string; route: string } {
  try {
    if (!request || typeof request !== 'object') return { method: 'OTHER', route: 'unmatched' };
    const candidate = request as { method?: unknown; routeOptions?: { url?: unknown } };
    const method = typeof candidate.method === 'string' && SAFE_METHODS.has(candidate.method)
      ? candidate.method
      : 'OTHER';
    const routeValue = candidate.routeOptions?.url;
    const route = typeof routeValue === 'string' && SAFE_ROUTE_PATTERN.test(routeValue)
      ? routeValue
      : 'unmatched';
    return { method, route };
  } catch {
    return { method: 'OTHER', route: 'unmatched' };
  }
}

function safeStatusCode(error: unknown, reply: FastifyReply): number {
  let candidate: unknown;
  try {
    if (error instanceof SearchPipelineError) candidate = error.status;
    else if (error instanceof SearchValidationError || error instanceof VisionValidationError) candidate = 400;
    else if (error && typeof error === 'object') {
      const value = error as { statusCode?: unknown; status?: unknown };
      candidate = value.statusCode ?? value.status;
    }
  } catch {
    candidate = undefined;
  }
  if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 400 && candidate <= 599) return candidate;
  return reply.statusCode >= 400 && reply.statusCode <= 599 ? reply.statusCode : 500;
}

/**
 * Install the root Fastify error handler before routes are registered. It never
 * forwards the original error to reply.send() or a logger, so the default
 * handler cannot serialize arbitrary message/stack/cause/properties.
 */
export function installSafeErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const statusCode = safeStatusCode(error, reply);
    const method = safeRequestSerializer(request).method;
    const route = safeRequestSerializer(request).route;

    try {
      app.log.error({
        event: 'unhandled_http_error',
        errorType: safeErrorType(error),
        statusCode,
        method,
        route,
      }, 'Unhandled HTTP request error');
    } catch {
      // A broken log destination must not send the original exception through Fastify's fallback logger.
    }

    if (reply.sent || reply.raw.headersSent) return;
    const response = {
      statusCode,
      error: STATUS_CODES[statusCode] ?? 'Error',
      message: statusCode >= 500 ? 'Internal Server Error' : 'Request could not be completed',
      code: 'unhandled_http_error',
    };
    try {
      reply.code(statusCode).send(response);
    } catch {
      // Last-resort response uses constants only and does not rethrow either error.
      try {
        reply.raw.statusCode = statusCode;
        reply.raw.setHeader('content-type', 'application/json; charset=utf-8');
        reply.raw.end(JSON.stringify(response));
      } catch {
        // If the connection is already unusable, close it without logging exception contents.
        try { reply.raw.destroy(); } catch { /* no safe recovery path remains */ }
      }
    }
  });
}
