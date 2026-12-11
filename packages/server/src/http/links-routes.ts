import { IdSchema, PublicLinkCreateInputSchema } from '@rideo/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Studio } from '../domain/studio';
import { AppError, toAppError } from '../errors';
import { sendMedia } from './routes';

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => schema.parse(value ?? {});

/** Public links (docs/design/public-links.md#surfaces): the project's routes and the public one. */
export function registerLinkRoutes(app: FastifyInstance, studio: Studio): void {
  const actor = () => studio.userActor();
  const pid = (req: FastifyRequest) =>
    parse(z.object({ id: z.string().regex(/^prj_[0-9a-z]{10,32}$/) }), req.params).id;

  app.get('/api/projects/:id/links', async (req) => studio.links.list(pid(req)));
  app.post('/api/projects/:id/links', async (req, reply) =>
    reply
      .code(201)
      .send(await studio.links.create(actor(), pid(req), parse(PublicLinkCreateInputSchema, req.body))),
  );
  app.delete('/api/projects/:id/links/:linkId', async (req) =>
    studio.links.revoke(actor(), pid(req), parse(z.object({ linkId: IdSchema }), req.params).linkId),
  );

  // The public route: the token is the access, and every refusal is the same plain 404
  // (docs/design/public-links.md#serving). HEAD is declared: a HEAD derived from GET answers `content-length: 0`.
  app.route({
    method: ['GET', 'HEAD'],
    url: '/api/links/:token/:name',
    handler: async (req, reply) => {
      const { token, name } = parse(
        z.object({ token: z.string().min(10).max(400), name: z.string().min(1).max(100) }),
        req.params,
      );
      const { projectId, link } = await studio.links.open(token, name);
      try {
        const out = await sendMedia(studio, req, reply, projectId, link.media.path, {
          'cache-control': 'no-store',
          'content-disposition': `inline; filename="${link.name}"`,
          'cross-origin-resource-policy': 'cross-origin',
          'referrer-policy': 'no-referrer',
          'x-robots-tag': 'noindex, nofollow',
        });
        studio.links.served(link);
        return out;
      } catch (err) {
        if (toAppError(err).code !== 'not_found') throw err;
        studio.links.missing(link);
        throw new AppError('not_found', 'This link does not exist or has expired');
      }
    },
  });
}
