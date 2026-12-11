import { z } from 'zod';
import { IdSchema, IsoDateSchema, MediaRefSchema } from './common';
import { AuthorSchema } from './review';

/** What a public link was made for (docs/design/public-links.md#the-link). */
export const PublicLinkTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('take'), clipId: IdSchema, shotId: IdSchema, takeId: IdSchema }),
  z.object({ kind: z.literal('resource'), resourceId: IdSchema }),
  z.object({ kind: z.literal('export'), exportId: IdSchema }),
]);
export type PublicLinkTarget = z.infer<typeof PublicLinkTargetSchema>;

/** A person's share, or a model's input for one job (docs/design/public-links.md#lifetime-and-permissions). */
export const PublicLinkPurposeSchema = z.enum(['share', 'model']);
export type PublicLinkPurpose = z.infer<typeof PublicLinkPurposeSchema>;

/** The URL's file name: lower-case words and the file's extension (`scene-3-shot-2-take-1.mp4`). */
export const PublicLinkNameSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?\.[a-z0-9]{1,5}$/);

/** A URL to one file of a project (`links/<id>.json`, docs/design/public-links.md#the-link). */
export const PublicLinkSchema = z.object({
  id: IdSchema,
  target: PublicLinkTargetSchema,
  /** The file it serves, fixed when it is made. */
  media: MediaRefSchema,
  name: PublicLinkNameSchema,
  purpose: PublicLinkPurposeSchema,
  /** The job a model link was made for. */
  jobId: IdSchema.nullable().default(null),
  /** SHA-256 of the secret, hex: the secret itself is in the URL only. */
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  expiresAt: IsoDateSchema.nullable().default(null),
  revokedAt: IsoDateSchema.nullable().default(null),
  createdBy: AuthorSchema,
  createdAt: IsoDateSchema,
});
export type PublicLink = z.infer<typeof PublicLinkSchema>;
/** A link as it is listed: never its hash. */
export type PublicLinkInfo = Omit<PublicLink, 'hash'>;

/** `POST /api/projects/:id/links` and MCP `link_create`. */
export const PublicLinkCreateInputSchema = z.object({
  target: PublicLinkTargetSchema,
  /** 1 to 365 days; left out, until revoked. */
  expiresInDays: z.number().int().min(1).max(365).optional(),
});
export type PublicLinkCreateInput = z.infer<typeof PublicLinkCreateInputSchema>;

/** How a job hands a stored video to a model (`RIDEO_MODEL_VIDEO_LINKS`, docs/design/public-links.md#videos-to-models). */
export const ModelVideoLinksSchema = z.enum(['auto', 'on', 'off']);
export type ModelVideoLinks = z.infer<typeof ModelVideoLinksSchema>;
