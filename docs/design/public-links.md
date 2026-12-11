# Public links

A **public link** is a URL to one file of a project (a take's video, a resource, an export) that works without an
account until it expires or is revoked. People use it to hand a file to someone or something outside the studio: a
provider's console, another tool, a person without an account. The studio uses it to hand a video to a model: a video
model reads a reference video, or the video it edits, from a URL, and HappyWan takes a `reference_video` only as an
`http(s)` or OSS URL, never inline (base64), unlike its images (up to 30 MB) and audio (up to 15 MB).

Review links ([review](review.md#reviews-and-share-links)) open a review: its player, its comments and its decisions.
A public link opens nothing but its file.

## The link

A link is a versioned document, `links/<id>.json`, like a review:

```ts
type PublicLink = {
  id: string;                    // lnk_…
  target:                        // what it was made for
    | { kind: 'take'; clipId: string; shotId: string; takeId: string }
    | { kind: 'resource'; resourceId: string }
    | { kind: 'export'; exportId: string };
  media: MediaRef;               // the file it serves, fixed when it is made
  name: string;                  // the URL's file name: scene-3-shot-2-take-1.mp4, sammy-walk.mp4, hiking-film.mp4
  purpose: 'share' | 'model';    // a person's share, or a model's input for one job
  jobId: string | null;          // the job a model link was made for
  hash: string;                  // SHA-256 of the secret
  expiresAt: string | null;      // null: until revoked
  revokedAt: string | null;
  createdBy: Author;
  createdAt: string;
};
```

The link serves the file its target had when it was made: a take made again, or a resource uploaded again, gives
the next link the new file and leaves this one as it was. The URL is

```
<RIDEO_PUBLIC_URL>/api/links/<projectId>.<linkId>.<secret>/<name>
```

with a 256-bit secret of which only the SHA-256 is stored, compared in constant time; the URL is returned once, when
the link is made, as a review link's is. The name ends in the file's extension (`.mp4`, `.png`, `.wav`): a provider
that reads the format from the URL sees it.

## Serving

`GET` and `HEAD /api/links/:token/:name` need no cookie and no token. They serve the link's file with its type and
length, byte ranges (`206` for `Range: bytes=…`), `cache-control: no-store` (a revoked link is not served from a
cache), `content-disposition: inline` with the name, `cross-origin-resource-policy: cross-origin` (another site may
play it), `referrer-policy: no-referrer` and `x-robots-tag: noindex`. A malformed token, an unknown project or link, a
wrong secret, another name, a revoked or expired link, or a file the storage no longer has answer a plain `404`
(`not_found`) that never says which.

## Lifetime and permissions

- **Shares** last 1 to 365 days (`expiresInDays`; the dialog offers 1, 7, 30 days or until revoked, 7 by default)
  or until revoked.
- **Model links** last 24 hours (a provider's task lives as long) and are revoked when their job ends: succeeded,
  failed or cancelled. A job that is queued again (a retry, a restart of the studio) keeps them.
- **Who.** Making a link public is choosing who sees the project's media: making and revoking one takes
  `project.manage` (directors, [accounts](accounts.md#users-roles-and-projects)); anyone who reads the project lists
  them. Jobs make model links as the studio. Both are audited (`link.created`, `link.revoked`: the project, the link,
  its target, purpose and expiry, never the secret).

## Videos to models

`RIDEO_MODEL_VIDEO_LINKS` (Settings → mm-gateway, [settings](settings.md#the-settings-table)) decides how a job hands a
stored video to a model:

| Value | A video goes as |
|---|---|
| `auto` (default) | a model link when the studio's public URL is `https` on a public host (not `localhost`, `*.local`, a loopback or private address), else inline |
| `on` | a model link: the public URL must reach the studio from the provider |
| `off` | inline (`data:video/mp4;base64,…`), as before |

With links on, these go as model links:

| Job | Video |
|---|---|
| `take.edit` | the take it edits ([take editing](take-editing.md)) |
| `shot.generate` | the shot's motion reference: a previz clip or a video of the project ([directing](directing.md)) |
| `shot.generate` (performance) | the performance prepared from the motion reference (normalized and trimmed to the shot), stored first ([performance](performance.md)) |

Images and audio stay inline. Videos made on the fly and never stored stay inline too: the pieces an upscale sends,
the range a mask is made from, the video a lip sync is laid on ([improvements](../improvements.md)).

**Measured** (the demo server, December 11, 2026, `auto` on its `https` public URL): a 2 s take of the hiking film
relit by HappyWan (`take.edit`, `models.edit: happywan`). The job made its model link, the provider fetched the take
through it four times (each `200`, from the studio's cache), the task took 6 minutes 40 seconds, the take came back
the same shot in warmer light and passed its check, and the link was revoked when the job ended. Before, the take went
inline, which HappyWan's reference does not take for a video (only an `http(s)` or OSS URL).

## Surfaces

| Surface | REST | MCP |
|---|---|---|
| list | `GET /api/projects/:id/links` (newest first, without the hash) | `links_list` |
| make | `POST /api/projects/:id/links` `{target, expiresInDays?}` → `201 {link, url}` (the URL once) | `link_create` |
| revoke | `DELETE /api/projects/:id/links/:linkId` → the link | `link_revoke` |
| open | `GET` / `HEAD /api/links/:token/:name` (public) | – |

The studio has a **Link** button on every take tile (beside Edit and Extend), every ready resource and every
finished export. It opens **Public link**: how long the link lasts, **Create**, then the URL with **Copy** and what it
gives (anyone with the link can download this file until it expires or is revoked), and the target's links that still
work, each with **Revoke**. The Overview's **Public links** card lists every link that still works (what it shows, a
share or a job's, who made it, when it expires) with **Revoke**; a job's links name the job.

## Observability

`rideo_public_links_total{event, purpose}` counts links `created`, `revoked`, `served` (a request answered `200` or
`206`) and `refused` (a `404`); `public link created` and `public link revoked` are logged with the project, the link
and its purpose. The request log keeps a link's project and id and drops its secret
(`/api/links/prj_….lnk_….…/name`), as it does a review link's and a `token=` query value
([observability](observability.md#logs)).

## Tests

`packages/shared/test/links.test.ts` (tokens, names, the files of targets, when model links are on, the redacted
request URL), `packages/server/test/unit/request-log.test.ts` (the request log without the secret),
`packages/server/test/integration/public-links.test.ts` (a link of each kind served whole, by range and by `HEAD`;
another name, a wrong secret, a malformed token, a revoked and an expired link refused alike; permissions and the
audit; MCP; an edit on a model that takes videos only by URL refused inline and done through a model link the mock
gateway fetched, revoked when the job ended) and `e2e/public-links.spec.ts` (desktop and phone: a take's link made,
opened without a session and revoked from the Overview).

`HEAD` on a link, a project's media and a review's media is declared beside `GET`: the `HEAD` route Fastify derives
from a `GET` answered `content-length: 0` for a reply without a body, so a client asking a file's length before it
fetches the bytes read an empty file.
