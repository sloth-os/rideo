# Freesound: recorded sounds for effects, ambience and music

Agents and people find recorded sounds on [Freesound](https://freesound.org) (Creative Commons sounds, from one-shot
effects to hour-long field recordings and music), hear them, and put them in the cut: an effect at a moment, an
ambience under a scene, music under a range, repeated with crossfades to fill it. The sound's licence decides whether
the project may use it, and its credit follows the cut into every export. An agent does all of it with one tool call
per sound (`freesound_place` with a query), sees the soundtrack it is editing as one resource, and has a prompt that
walks through scoring and sounding a film with every audio tool the studio has
([agents](#agents-tools-a-resource-and-a-prompt)).

Status: implemented. The real API is tested in CI with the repository's `FREESOUND_API_KEY`
([tests](#tests)).

## Research

| Finding | Source | What Rideo does with it |
|---|---|---|
| APIv2 at `https://freesound.org/apiv2/`; token authentication with `Authorization: Token <key>` (or `?token=`); a key is "per application" | [Authentication](https://freesound.org/docs/api/authentication.html), [overview](https://freesound.org/docs/api/overview.html) | The key lives in mm-gateway as a proxy account header; Rideo calls `/proxy/freesound.org/apiv2/…` ([the API](#the-api-through-mm-gateway)) |
| Token keys reach search, sound details, similar sounds, packs and previews; **original files need OAuth2** (a Freesound user signs in), as do uploads, ratings and bookmarks | [Resources](https://freesound.org/docs/api/resources_apiv2.html) | Rideo imports the HQ MP3 preview ([previews](#previews-not-originals)); originals are not planned |
| `GET /apiv2/search/` takes `query`, `filter` (`field:value`, ranges `[a TO b]`, `(x OR y)`), `sort`, `fields`, `page`, `page_size` (≤ 150), `group_by_pack`; answers `{count, next, previous, results}` | [Resources: search](https://freesound.org/docs/api/resources_apiv2.html) | One search builder (`freesoundQuery()`), validated both ways with zod |
| Unknown names in `fields` are ignored; descriptors (`bpm`, `loopable`, `tonality`, `single_event`, …) can be asked for in `fields` and filtered | Freesound's source, `apiv2/serializers.py` (`requested_fields`) | Results carry tempo, key and loopability where Freesound analysed them, for the agent that cannot listen |
| `license` is the Creative Commons **deed URL** (`obj.license.deed_url`), e.g. `https://creativecommons.org/licenses/by/4.0/`; search filters by **name** (`Attribution`, `Creative Commons 0`, `Attribution NonCommercial`, `Sampling+`) | `apiv2/serializers.py` `get_license`; search facets in `utils/search` | [The licence table](#licences) maps both |
| Every sound has a category of the Broad Sound Taxonomy (`Music`, `Instrument samples`, `Speech`, `Sound effects`, `Soundscapes`, each with sub-categories), user-given or estimated; `filter=category:"Sound effects"` | `_docs/bst_description_v1.1_250725.csv`, `Sound.category_names` | [Kinds](#kinds) are these categories |
| Previews are public files on `https://cdn.freesound.org/previews/…` (`-hq.mp3`, `-lq.mp3`, `-hq.ogg`, `-lq.ogg`); old `freesound.org/data/previews/…` URLs answer 301 to the CDN | Probe 2026-12-17: sound 1234's HQ MP3 is `audio/mpeg`, 44.1 kHz stereo, ~177 kbps, CORS `*`, no key | Imports download it like a gateway output, from Freesound's hosts only |
| A missing or wrong key: `401 {"detail": "Authentication credentials were not provided."}` / `{"detail": "Invalid token"}` | Probe 2026-12-17 | `freesound_unavailable` with the reason ([errors](#errors)) |
| 60 requests a minute and 2,000 a day per key; over it, `429` with a `detail` | [Overview: throttling](https://freesound.org/docs/api/overview.html) | A studio-wide budget of 60 a minute, caches, and `freesound_rate_limited` |
| The free API is for **non-commercial** use; sounds are under their own CC licence; "Credit Freesound and sound creators in accordance with the sounds' licenses"; only "limited intermediate copies" | [API terms](https://freesound.org/help/tos_api/), [terms of use](https://freesound.org/docs/api/terms_of_use.html) | The Settings card says so; [credits](#credits) for every export; caches in memory only, imports kept as the project's media |

The sources are kept in `research_notes/Freesound/sources.md`.

## The API through mm-gateway

Freesound is an API with a key, so it goes where every other keyed call goes: through the gateway proxy
(`ProxyClient`, [AI gateway](ai-gateway.md#proxy-usage-llm-vision-stt-embeddings)). The endpoint **Sound library**
([settings](settings.md#provider-endpoints-and-api-keys)) names the API; the key is the gateway proxy account's
`authorization: Token <key>` header, written by the studio when the key is set in Settings
([registration](settings.md#registration-in-mm-gateway)) or configured in the gateway by its operator.

| Call | Path (under `apiv2/`) | Used by |
|---|---|---|
| Search | `search/?query=…&filter=…&sort=…&fields=…&page=…&page_size=…` | `freesound_search`, the Freesound tab, `freesound_place` with a query |
| A sound | `sounds/{id}/?fields=…` | `freesound_get`, import, the preview route when the sound is not cached |
| Similar sounds | `sounds/{id}/similar/?fields=…&page=…&page_size=…` | `freesound_similar`, **More like this** |
| A pack's sounds | `packs/{id}/sounds/?fields=…&page=…&page_size=…` | `freesound_pack` |
| Settings test | `search/?query=rain&page_size=1&fields=id` | The card's **Test** |

Every call asks for the same `fields`:
`id,name,tags,description,username,license,duration,previews,avg_rating,num_ratings,num_downloads,category,subcategory,type,channels,samplerate,pack,pack_name,created,bpm,loopable,tonality,single_event`.
The answer is parsed with a lenient zod schema (unknown keys dropped, nulls allowed) and normalized to a
`FreesoundSound`:

```ts
type FreesoundSound = {
  id: number; name: string; author: string;            // username
  url: string;                                          // https://freesound.org/s/{id}/
  durationSec: number; tags: string[];                  // at most 30
  description: string;                                  // tags stripped, at most 600 characters
  license: { id: 'cc0' | 'by' | 'by-nc' | 'sampling+' | 'other'; version: string | null; url: string };
  kind: FreesoundKind | null;                           // from its category
  category: string | null; subcategory: string | null;
  previews: { hq: string | null; lq: string | null };   // the MP3 previews
  rating: number | null; ratings: number; downloads: number;
  channels: number | null; sampleRate: number | null; format: string | null;
  pack: { id: number; name: string | null } | null;
  bpm: number | null; loopable: boolean | null; tonality: string | null; oneShot: boolean | null;
};
```

### Previews, not originals

A token key gets previews; originals need each person's Freesound sign-in (OAuth2 with PKCE, 24-hour tokens), which
is not planned. Rideo imports the **HQ MP3 preview** (about 128–180 kbps, 44.1 kHz): the format and rate of the
studio's generated audio, decoded by every browser the editor runs in. Previews are public files, so they are
downloaded directly from their host like a gateway output (`MediaStore.importUri`), with no key, and only from
`https` URLs on `freesound.org` or its subdomains, or from the gateway's own origin (the mock serves its own). A
preview URL anywhere else is refused (`gateway_error`): a changed answer cannot make the studio fetch an arbitrary
address.

### Budget and caches

- **60 calls a minute** for the whole studio (a token bucket refilled at one a second); a call over it fails at once
  with `freesound_rate_limited` and the seconds to wait, rather than queueing behind other people's searches.
  Freesound's own `429` (the daily 2,000 too) is the same error. Preview downloads are files, not API calls: they
  are not counted.
- **Searches** are cached for 10 minutes (200 answers), **sounds** for an hour (1,000); a search fills the sound
  cache, so hearing or importing a result costs no call. Caches are memory only: nothing from Freesound is stored
  but the previews imported into projects.

## Kinds

What the sound is for, as one of Freesound's top-level categories. A kind sets the search's category, the resource's
role and the track it goes on:

| Kind | Freesound category | Resource role | Track | Stem |
|---|---|---|---|---|
| `effect` | `Sound effects` | `sfx` | Effects (`trk_effectstrack01`) | effects |
| `ambience` | `Soundscapes` | `sfx` | Ambience (`trk_ambiencetrack01`, made when missing) | effects |
| `music` | `Music` | `music` | Music (`trk_musicbed000001`) | music |
| `speech` | `Speech` (walla, crowds, radio voices) | `sfx` | Effects | effects |
| `instrument` | `Instrument samples` (stingers, single notes) | `music` | Music | music |
| `any` | none | by the sound's own category, else `sfx` | by the sound's own category, else Effects | |

## Licences

| Id | Freesound search name | Deed URL path | Credit required | Commercial use | Allowed by default |
|---|---|---|---|---|---|
| `cc0` | `Creative Commons 0` | `/publicdomain/zero/` | no (credited anyway) | yes | yes |
| `by` | `Attribution` | `/licenses/by/` | yes | yes | yes |
| `by-nc` | `Attribution NonCommercial` | `/licenses/by-nc/` | yes | **no** | no |
| `sampling+` | `Sampling+` | `/licenses/sampling+/` | yes | limited (retired licence) | no |
| `other` | – | anything else | – | – | never |

- The project setting **Freesound licences** (`settings.freesound.licenses`, default `cc0` and `by`) is what a search
  asks for when it names none, and what import and place accept: a sound under another licence is refused with
  `validation_error` naming its licence and the setting. A search may ask for any licence (looking is free).
- All four licences asked for: the search has no licence filter. Otherwise
  `license:("Creative Commons 0" OR "Attribution")`.
- The licence is read from the deed URL (the API's answer), else from the name; the version comes from the URL
  (`4.0`, `3.0`, `1.0`).

## Search

```ts
type FreesoundSearchInput = {
  query?: string;                      // words, "phrases", +must, -not; empty: everything the filters allow
  kind?: FreesoundKind;                // default any
  minSec?: number; maxSec?: number;    // duration range
  licenses?: LicenseId[];              // default: the project's (else cc0, by)
  sort?: 'relevance' | 'downloads' | 'rating' | 'newest' | 'shortest' | 'longest';
  loopable?: boolean;                  // only sounds Freesound found loopable
  bpm?: { min?: number; max?: number };
  page?: number; pageSize?: number;    // 1-based; at most 50 a page
  projectId?: string;                  // its licences, and which results it already has
};
```

`freesoundQuery()` (shared, pure) turns it into the API's parameters, for example
`filter=category:"Sound effects" duration:[0.5 TO 6] license:("Creative Commons 0" OR "Attribution")` and
`sort=score`. Sorts map to `score`, `downloads_desc`, `rating_desc`, `created_desc`, `duration_asc` and
`duration_desc`; `loopable` adds `loopable:true`, a tempo range `bpm:[90 TO 110]`. The answer is
`{count, page, pages, results: FreesoundSound[], filter, licenses}` with `inProject` (the resource id) on results
the project already imported.

## Import and place

**Import** (`POST /api/projects/:id/freesound/import`, `freesound_import`): the sound's details (cached), the licence
check, the HQ preview downloaded to `media/freesound/<name>-<hash12>.mp3`, and one resource in one commit:

```ts
resource = {
  kind: 'audio', role: 'sfx' | 'music', origin: 'stock',
  name: '<sound> — <author>', media,                     // the preview, probed for its duration
  credit: { source: 'freesound', id: '123', name, author, url,
            license: { id: 'by', version: '4.0', url: 'https://creativecommons.org/licenses/by/4.0/' } },
};
```

A sound has one resource id per project (`res_fsnd` and the sound's id in base 36), so a sound already imported is
not downloaded again: its resource is returned (`created: false`).
Sounds longer than 30 minutes are refused (`validation_error`).

**Place** (`POST /api/projects/:id/freesound/place`, `freesound_place`): import, then items on a track, in one more
commit (`Place “<sound>” from Freesound at 12.0 s`):

```ts
type FreesoundPlaceInput = {
  soundId?: number;                     // this sound, or:
  query?: string; search?: Omit<FreesoundSearchInput, 'query' | 'page' | 'projectId'>;  // the best match
  at: number;                           // seconds on the cut
  kind?: FreesoundKind;                 // the track (Kinds), unless trackId names an audio track
  trackId?: string;
  in?: number; out?: number;            // the part of the sound, source seconds
  lengthSec?: number;                   // how long it plays on the cut
  fill?: boolean;                       // repeat it to fill lengthSec (ambiences, loops)
  gainDb?: number;                      // clip gain (audio.gainDb, -30…30)
  fadeIn?: number; fadeOut?: number;    // seconds
};
```

- **With a query**, the first search result (Freesound's order) that the project's licences allow, that is no longer
  than 30 minutes, and that is at least `lengthSec` long unless `fill` is set, is placed; with `fill`, loopable
  sounds are asked for first and any sound after that. No match is `not_found` naming the search.
- **The items** come from `placementItems()` (shared, pure): one item when the part is long enough (cut to
  `lengthSec`), else, with `fill`, copies laid end to end that overlap by a crossfade (a quarter of the part, at most
  one second) with equal-power fades (`audio.fadeCurve`), the first with `fadeIn`, the last with `fadeOut` and cut to
  end at `at + lengthSec`; at most 50 copies (more is `validation_error`). Without `fill` and longer than the part,
  the item is the part. The label is the sound's name.
- The answer is `{sound, resource, created, trackId, itemIds}`.

## Credits

`stockCredits(timeline, resources)` (shared, pure) lists the stock sounds a cut uses, in the order they first play,
once each, in Freesound's own attribution format (`Sound.attribution_texts`: the name, `by` the username, the short
link, `License:` the licence's name with its version):

```
Sounds from Freesound (freesound.org):
Door creak.wav by jdoe -- https://freesound.org/s/123/ -- License: Attribution 4.0
Rain on tin roof by someone -- https://freesound.org/s/456/ -- License: Creative Commons 0
```

- CC0 sounds are listed too: not required, but credit is courtesy and costs nothing.
- **Exports** record the credits of the timeline they rendered (`Export.credits`), so a film's credits never change
  after it is made; the export's row lists them with **Copy credits**.
- `GET /api/projects/:id/credits` and `audio_credits` give `{credits, text}` for the cut as it is now; the Freesound
  tab shows them.
- Credits are **not** written into the export's C2PA manifest, which never carries people's names
  ([provenance](provenance.md#exports)); the creator's credit is the person's to place (end titles, description).

## Agents: tools, a resource and a prompt

The tools call the same service as the REST routes (`FreesoundService`, `packages/server/src/domain/freesound.ts`):

| Tool | Does |
|---|---|
| `freesound_search` | a search ([above](#search)); results with licence, length, tags, tempo, loopability and a studio preview URL |
| `freesound_get` | one sound with everything the API says about it |
| `freesound_similar` | sounds that sound like it (Freesound's similarity) |
| `freesound_pack` | the other sounds of its pack (variations of one recording session) |
| `freesound_import` | a sound into the project's resources, credited |
| `freesound_place` | a sound, or the best match of a query, onto the cut: one call per effect, ambience or music cue |
| `audio_credits` | the credits of the cut |
| `soundtrack_get` | the soundtrack: tracks, items with their sources and credits, each scene's sound, the gaps |

**`rideo://projects/{projectId}/soundtrack`** is the same soundtrack as a resource. `soundtrackSummary(docs)`
(shared, pure) gives:

- every audio item (and the primary track's production sound) with its track, stem, start and end on the cut,
  label, source (`take`, `dialogue`, `generated`, `stock`, `synthesized`, `upload`, `library`, `url`, `inbox`) and
  credit;
- each scene's span on the cut (from its takes on the primary track) with how many dialogue, effects, ambience and
  music items sound in it;
- the **gaps**: stretches of at least 2 s with no music, and scenes with no effects or ambience; the mix's ducking.

The prompt **`sound_the_film`** (`projectId`, optional `sceneId`) gives the scenes with their action and what sounds
in them, then the steps, naming the tools: an ambience per scene (`freesound_place` with `kind: ambience`, `fill`,
low gain), effects at their moments (`freesound_search` → `freesound_place`, or `effects_generate` when nothing
recorded fits, or `sound_create` for a designed sound; walla and radio voices with `kind: speech`), music
(`freesound_place` with `kind: music` and `fill`, or `score_generate`), levels (`timeline_apply` with `set_audio`,
`set_volume`, `set_fades`, `set_mix` for ducking; `audio_match` for loudness; `audio_isolate` for a line's voice alone), listening (`export_render`, then `export_feedback`), and the credits
(`audio_credits`).

## In the studio

- **Sounds → Freesound** (a tab beside the designs): a search box with the kind, length and sort, the project's
  licences as chips (changed in Project settings); results with name, author, length, licence, tags and tempo;
  **Play** (the preview streams through the studio: `GET /api/freesound/sounds/:id/preview`, cached a day by the
  browser), **Add to cut** at a time on the kind's track, with **Fill** and a length for loops, **More like this**,
  **More**; and the cut's **Credits** with **Copy**. With the sound library off, the tab says how to turn it on.
- **Settings → Sound library**: provider (Off, Freesound; unset: Freesound when a key is set here), API base URL
  (default `https://freesound.org/apiv2`), API key; the card's status and **Test** like every endpoint.
- **Project settings → Freesound licences**: the four licences as checkboxes, at least one.
- **Exports**: an export with credits lists them with **Copy credits**.

## Surfaces

| | REST | MCP |
|---|---|---|
| Search | `GET /api/freesound/search?query=…&kind=…&minSec=…&maxSec=…&licenses=cc0,by&sort=…&loopable=…&bpmMin=…&bpmMax=…&page=…&pageSize=…&projectId=…` | `freesound_search` |
| A sound | `GET /api/freesound/sounds/:soundId` | `freesound_get` |
| Similar | `GET /api/freesound/sounds/:soundId/similar?page=…&pageSize=…` | `freesound_similar` |
| Pack | `GET /api/freesound/packs/:packId/sounds?page=…&pageSize=…` | `freesound_pack` |
| Preview | `GET /api/freesound/sounds/:soundId/preview?quality=hq\|lq` (audio) | the URL in results |
| Import | `POST /api/projects/:id/freesound/import` `{soundId, kind?}` | `freesound_import` |
| Place | `POST /api/projects/:id/freesound/place` | `freesound_place` |
| Credits | `GET /api/projects/:id/credits` | `audio_credits` |
| Soundtrack | `GET /api/projects/:id/soundtrack` | `soundtrack_get`, `rideo://projects/{id}/soundtrack` |

Searching, a sound, similar, pack and preview need a signed-in caller (a search naming a project needs its
`project.read`); import and place need `project.edit`; credits and soundtrack `project.read`. The MCP tools ask the
same.

## Errors

| Code | Status | When |
|---|---|---|
| `freesound_unavailable` | 422 | the sound library is off; or Freesound refused the key (401/403), the gateway has no proxy for its domain or no account in it: the detail says which |
| `freesound_rate_limited` | 429 (retryable, `retry-after`) | the studio's 60 calls a minute are spent, or Freesound answered 429 |
| `not_found` | 404 | no such sound or pack; no search result fits a `freesound_place` query |
| `validation_error` | 400 | the sound's licence is not allowed in the project; longer than 30 minutes; a fill of more than 50 copies; a track that is not an audio track |
| `gateway_error` | 502 (retryable) | Freesound or its CDN answered 5xx or timed out; an answer that is not Freesound's shape; a preview URL off Freesound's hosts |

## Observability

- `rideo_freesound_total{op, outcome}`: `op` is `search`, `sound`, `similar`, `pack`, `preview`, `import`, `place`;
  `outcome` is `ok`, `cached`, `error`, `rate_limited`, `unavailable`, `refused` (licence).
- Logs: `freesound call` (`op`, `status`, `ms`, `cached`), `freesound import` and `freesound place` with `projectId`,
  `soundId`, `resourceId`, `itemIds`, `actor`. Never the key (the gateway holds it).

## Mock gateway

The mock gateway answers `/proxy/freesound.org/apiv2/…` from a catalogue of 24 sounds (`freesound.ts`): every kind,
every licence (deed URLs as the API gives them), lengths from 0.4 s to 3 minutes, some loopable with a tempo, two
packs. It applies the query's words to name, tags and description, the `category`, `license`, `duration`,
`loopable` and `bpm` filters, the sorts and the paging as the API does, and answers `sounds/{id}/`, `similar/` (same
category) and a pack's sounds. Previews are MP3s it makes with ffmpeg (a tone, noise or chord by kind, at most 20 s)
at `/freesound-cdn/previews/{id}-hq.mp3` on its own origin. A query with `rate-limit` answers 429 and one with
`bad-key` 401, like Freesound.

## Tests

| Level | File | What |
|---|---|---|
| Unit (shared) | `packages/shared/test/freesound.test.ts` | the query builder (kinds, licences, ranges, sorts), licence parsing from URLs and names, the API answer normalized, `placementItems` (one item, trims, fills with crossfades, the 50-copy limit), credits (order, once each, format), the soundtrack summary (scenes, gaps), the prompt |
| Unit (web) | `packages/web/test/freesound.test.tsx` | the tab's search parameters, place forms and their checks, lengths as people read them; the tab searching and placing a filled bed, its credits, and the tab with the library off |
| Unit (server) | `packages/server/test/unit/freesound-client.test.ts` | error mapping (401, 403, gateway problems, 404, 429, 5xx, bad shapes), caches, the minute budget, the preview host check |
| Integration | `packages/server/test/integration/freesound.test.ts` | the mock gateway: search, sound, similar, pack, preview stream; import (once), place (each kind's track, a query, fill, trims, gain), the licence gate, credits and an export's credits, rate limits, the library off, REST and MCP the same, the Settings test |
| End to end | `e2e/freesound.spec.ts` (desktop and mobile) | the Settings card and its test; the Freesound tab: search, play a preview, add to the cut with fill, credits copied, More like this, the project's licences changed in Project settings |
| Real API | `e2e/real/freesound/freesound.spec.ts` (`playwright.freesound.config.ts`) | a real mm-gateway with a `freesound.org` proxy whose account is `Token ${FREESOUND_API_KEY}`, and a studio: search each kind, a sound, similar, a preview, import, place with fill, credits; the CI job `Freesound (real API)` runs it on pushes to main when the secret is set |

## Not planned

Original files (each person's OAuth2 sign-in), uploading or describing sounds on Freesound, bookmarks, ratings and
comments, geotag search, searching by a sound's similarity vector beyond **More like this**, and storing search
results beyond the caches.
