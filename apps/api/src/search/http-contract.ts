import type { FastifyReply } from 'fastify';
import { publicErrorCode, reasonCodeFor } from './public-errors.js';
import type { SearchPipelineError } from './types.js';

export interface SearchPipelineHttpFailure {
  status: number;
  body: {
    error: string;
    code: string;
    reasonCode?: string;
  };
}

/** The stable public { error, code, reasonCode? } representation used by Fastify. */
export function serializeSearchPipelineError(error: SearchPipelineError): SearchPipelineHttpFailure {
  const reasonCode = reasonCodeFor(error.code);
  return {
    status: error.status,
    body: {
      error: error.message,
      code: publicErrorCode(error.code),
      ...(reasonCode ? { reasonCode } : {}),
    },
  };
}

/** Send the shared search-failure contract through a real Fastify reply. */
export function sendSearchPipelineError(reply: FastifyReply, error: SearchPipelineError): FastifyReply {
  const response = serializeSearchPipelineError(error);
  return reply.code(response.status).send(response.body);
}
