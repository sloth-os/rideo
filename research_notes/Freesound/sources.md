# Freesound: sources (read December 17, 2026)

Notes behind [docs/design/freesound.md](../../docs/design/freesound.md#research).

## The official API documentation

- [APIv2 overview](https://freesound.org/docs/api/overview.html): base `https://freesound.org/apiv2/`; "Downloading
  original sound files requires OAuth2 authentication"; "Retrieving previews does not require OAuth2
  authentication"; "The standard usage rate is set to 60 requests per minute and 2000 requests per day" (original
  downloads, uploads and the like 30 a minute and 500 a day); limits count per user across all of a user's keys; over
  the limit the API answers 429 with a `detail`; errors are JSON with `detail`.
- [Authentication](https://freesound.org/docs/api/authentication.html): token authentication as `?token=KEY` or the
  header `Authorization: Token KEY`; keys from `https://freesound.org/apiv2/apply` ("You should get a different API
  key for every application you develop"); OAuth2 (authorization code with PKCE S256, 10-minute codes, 24-hour access
  tokens, `Authorization: Bearer`) for a user's own actions and original files.
- [Resources](https://freesound.org/docs/api/resources_apiv2.html): `GET /apiv2/search/` with `query`, `filter`
  (`field:value`, `[a TO b]`, `[* TO b]`, `(x OR y)`, quoted multi-word values), `sort` (`score`, `duration_desc`,
  `duration_asc`, `created_desc`, `created_asc`, `downloads_desc`, `downloads_asc`, `rating_desc`, `rating_asc`),
  `fields` (default `id,name,tags,username,license`), `page`, `page_size` (default 15, at most 150), `group_by_pack`,
  `similar_to`/`similarity_space` (`laion_clap`, `freesound_classic`); the answer `{count, next, previous, results}`.
  Sound instance `GET /apiv2/sounds/<id>/` (fields id, url, name, tags, description, category, subcategory, license,
  type, channels, bitrate, bitdepth, duration, samplerate, username, pack, previews, images, num_downloads,
  avg_rating, num_ratings, …); `previews` has `preview-hq-mp3` (~128 kbps), `preview-lq-mp3` (~64 kbps),
  `preview-hq-ogg` (~192 kbps), `preview-lq-ogg` (~80 kbps); `GET /apiv2/sounds/<id>/similar/`;
  `GET /apiv2/packs/<id>/sounds/`; the original's `download/` is "OAuth2 required". Descriptors (bpm, loopable,
  tonality, single_event, loudness, …) can be requested in `fields` and filtered (e.g. `filter=bpm:60`); "these
  features are automatically extracted and might not be always accurate".
- [API terms of use](https://freesound.org/docs/api/terms_of_use.html) and [the full API terms](https://freesound.org/help/tos_api/):
  "You can use the Freesound API for free only for non-commercial purposes"; commercial terms "negotiated on a case by
  case basis"; "Credit Freesound and sound creators in accordance with the sounds' licenses"; only "limited
  intermediate copies" as needed, no full copies of the database; one key per application.

## Freesound's source code (github.com/MTG/freesound, master)

- `apiv2/serializers.py`: `get_license` returns `obj.license.deed_url` (the Creative Commons deed URL, not a name);
  previews are `prepend_base(obj.locations("preview.HQ.mp3.url"))` and friends; `requested_fields` drops fields
  nobody asked for and ignores unknown names; descriptor fields get accessors on request;
  `DEFAULT_FIELDS_IN_SOUND_DETAIL` includes `pack_name`.
- `freesound/settings.py`: `CDN_PREVIEWS_URL = "https://cdn.freesound.org/previews/"`; the Broad Sound Taxonomy is
  loaded from `_docs/bst_description_v1.1_250725.csv`.
- `_docs/bst_description_v1.1_250725.csv`: the categories `Music` (Solo percussion, Solo instrument, Multiple
  instruments, Other), `Instrument samples` (Percussion, String, Wind, Piano / Keyboard instruments, Synths /
  Electronic, Other), `Speech` (Solo speech, Conversation / Crowd, Processed / Synthetic, Other), `Sound effects`
  (Objects / House appliances, Vehicles, Other mechanisms, engines, machines, Human sounds and actions, Animals,
  Natural elements and explosions, Experimental, Electronic / Design, Other), `Soundscapes` (Nature, Indoors, Urban,
  Synthetic / Artificial, Other).
- `sounds/models.py`: `Sound.category_names` is the user's category, else the estimated one from analysis;
  `License` has `name`, `abbreviation`, `deed_url`, `legal_code_url`; licence names contain "0", "NonCommercial",
  "Attribution" or "Sampling".
- `utils/search/__init__.py`: licence facets are names (`'Attribution'`, `'Creative Commons 0'`, …): the search filter
  takes names.

## Probes (December 17, 2026, no key)

- `GET https://freesound.org/apiv2/search/?query=door&page_size=1` without a key: `401`,
  `{"detail":"Authentication credentials were not provided."}`, `www-authenticate: Bearer realm="api"`; with
  `Authorization: Token not-a-real-key`: `401`, `{"detail":"Invalid token"}`.
- The page of sound 1234 links `https://cdn.freesound.org/previews/1/1234_600-hq.mp3` (and `-lq.mp3`, `-lq.ogg`) and
  `creativecommons.org/licenses/by/4.0/`. The HQ MP3: `200`, `audio/mpeg`, 471,994 bytes, MP3 44.1 kHz stereo,
  21.3 s, ~177 kbps, `access-control-allow-origin: *`, no key needed.
  `https://freesound.org/data/previews/1/1234_600-hq.mp3` answers `301` to the CDN.
