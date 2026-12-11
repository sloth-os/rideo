import { redactUrl } from '@rideo/shared';
import type { FastifyRequest } from 'fastify';

/**
 * A request as the log shows it (pino's `req` serializer): the secrets of review and public links and the values of
 * `token=` cut to `…` (docs/design/observability.md#logs).
 */
export function requestForLog(req: Pick<FastifyRequest, 'method' | 'url' | 'headers' | 'ip' | 'socket'>) {
  return {
    method: req.method,
    url: redactUrl(req.url ?? ''),
    host: req.headers?.host,
    remoteAddress: req.ip,
    remotePort: req.socket?.remotePort,
  };
}
