# Agents: prompts, resources, recipes

Agents drive Rideo through MCP ([mcp](mcp.md)). Beyond the tool catalogue, they get **prompts** that frame common
jobs with the project's own material, **resources** that answer the questions those jobs ask, **recipes** (named,
parameterized sequences of tool calls that run on the server, for any project of the studio) and tools that work on
many things at once: variations of many shots and casting every voice.

## Prompts

MCP prompts (`prompts/list`, `prompts/get`) are templates the client offers its user ("/rideo:direct_scene" in Claude
Code). Rideo fills them with the project's material when they are fetched:

| Prompt | Arguments | What it gives the agent |
|---|---|---|
| `direct_scene` | `projectId`, `sceneId` | the scene (heading, action, dialogue), its characters and elements with their lock state, the shots planned for it with their directing, the camera moves; the steps: plan or adjust shots (`shot_update`: camera, lens, end frames, motion references), generate (`clip_generate`, `shot_regenerate`), compare variations, select, approve, and show each step in the studio (`ui_focus`) |
| `address_review_notes` | `projectId`, `reviewId?` | the open threads ([review](review.md)) on takes and the export, with times, drawings and replies; the steps: decide per note (a take edit, a regeneration, a timeline op), do it, reply with what changed (`comment_reply`), resolve (`comment_resolve`), then ask for a decision again |
| `cast_voices` | `projectId` | the speaking characters and their voices; the steps: `voices_cast`, audition the candidates, pick and lock |
| `dub_film` | `projectId`, `language` | the cut's lines and existing languages; the steps: `localize` with dubbing, check and correct translations, export the language variant |
| `make_variations` | `projectId`, `clipId` | the clip's shots and takes; the steps: `batch_variations`, compare, `take_select` |
| `sound_the_film` | `projectId`, `sceneId?` | the scenes with their action and what sounds in them, the gaps, the credits; the steps: an ambience per scene, effects at their moments, music, levels and ducking, listening, credits, naming the Freesound, generation, synthesis and mixing tools ([Freesound](freesound.md#agents-tools-a-resource-and-a-prompt)) |

Each prompt is one user message: the material as Markdown, then the steps, naming the tools. Arguments are validated;
an unknown project or scene is an MCP error.

## Resources

| URI | Content |
|---|---|
| `rideo://recipes` | the studio's recipes, built-in ones first (JSON) |
| `rideo://projects/{projectId}/review-notes` | open review threads, grouped by take and export (JSON) |
| `rideo://projects/{projectId}/scenes/{sceneId}` | a scene with its clips, shots, selected takes and their consistency (JSON) |
| `rideo://projects/{projectId}/timeline` | the cut: tracks and items with their source, timing and effects (JSON) |
| `rideo://projects/{projectId}/soundtrack` | the soundtrack: every audio item with its stem, times, source and credit; each scene's span and sound; the gaps (JSON) |

## Recipes

A recipe is a named sequence of **tool calls** with parameters, like a skill or a tool of other studios, that any
member can run on any project. It acts only on the project it runs in:

```ts
type Recipe = {
  id: string;                 // rcp_…, or builtin:<name>
  name: string;               // "Storyboard to animatic"
  description: string;
  params: { name: string; type: 'string' | 'number' | 'boolean' | 'id' | 'ids';
            description?: string; default?: unknown; required?: boolean }[];
  steps: {
    tool: string;             // an MCP tool, e.g. "storyboard_generate"
    args: Record<string, unknown>;   // "{{param}}", "{{item}}", "{{steps.0.id}}" placeholders
    forEach?: string;         // "{{param}}" of a list: the step runs once per element ({{item}})
    wait?: boolean;           // the step's jobs must finish before the next step
    label?: string;
  }[];
  createdBy: Author; createdAt: string;
};
```

- **Placeholders.** A string that is only a placeholder takes the value as it is (a number, a list); inside a
  longer string it is interpolated. `{{projectId}}` is always set, to the project the recipe runs in, and is how a step
  names it; `{{steps.<k>.<path>}}` reads an earlier step's result (`steps.0.id` is the job id a step returned).
- **Built-in recipes** ship with Rideo (read-only): *Storyboard to animatic* (`storyboard_generate` → wait →
  `storyboard_approve_all` → `animatic_build`), *Cast every voice* (`voices_cast` with pick and lock → wait),
  *Dub and export a language* (`localize` with dubbing → wait → `export_render` of the dubbed variant), *Variations
  of a clip* (`batch_variations` → wait).
- **Studio recipes** are JSON documents on the storage backend (`<root>/recipes/<id>.json`), created by people and
  agents (`recipe_create`, `POST /api/recipes`), validated (every step names a known tool a recipe may use and acts on
  the project the recipe runs in; its static arguments pass the tool's schema where no placeholder stands), and deleted
  by their author or an admin.
- **One project.** A recipe acts only on the project it runs in. A run is authorized for that project alone (below),
  and its job runs the steps without asking anyone about theirs: like every job, it has no caller of its own and runs
  under whatever principal the queue happens to run it under, or none. So every step names the run's project: its tool
  takes a `projectId`, and the step's `projectId` is `{{projectId}}`. A tool that takes none acts on the studio rather
  than a project (`project_list`, `project_create`, `project_import`, `settings_get`, `settings_update`, the brand kit
  tools, `recipes_list`, `recipe_create`, `recipe_delete`, `notifications_list`, `camera_moves`, the library tools that
  read or change the library) and may not be a step; a tool whose `projectId` may be left out (`ui_sessions`,
  `ui_notify`, `watermark_detect`) must be given it. No tool takes another argument that names a project
  (`recipes.test.ts` checks the registry for one). The rule is checked three times, each a `validation_error` naming
  the step and the argument:
  - when a recipe is saved: a `projectId` that is missing or written out (a literal id, even that of the project it
    will run in) is refused: "step 2 (character_create): projectId is "prj_…": it must be {{projectId}}, the project
    the recipe runs in". One made of another placeholder (a parameter, `{{item}}`, an earlier step's result) is checked
    when the recipe runs. A tool that takes no `projectId` is refused as a tool: "step 1: recipes may not use
    project_list, which takes no projectId: a recipe acts only on the project it runs in";
  - when a run starts, and again when its job begins (a recipe saved or a job queued before the rule, a job enqueued
    directly): with the run's parameters and project filled in (and the items of a `forEach` over a parameter), every
    step's `projectId` must be the run's project ("… it must be prj_…, the project the recipe runs in"); a literal
    id stored before the rule passes only when it is that project. The job refuses before its first step;
  - before each step: its `projectId` with every placeholder filled in, an earlier step's result included, must be the
    run's project, or the job fails there, before the step runs.
- **Tabs.** Outside auth mode `none` a `ui_*` step reaches only the tabs on the run's project: its `sessionId` (a
  parameter, say) picks one of them and never a tab elsewhere, and `ui_sessions` shows those tabs with that project
  alone ([who sees and steers which tabs](realtime-sync.md#who-sees-and-steers-which-tabs)).
- **Tools a recipe may not use.** A step may not run a recipe (`recipe_run`), nor use a
  [studio library](library.md#surfaces) tool but `library_status`: not those that change the library or a project
  through it (`library_save`, `library_update`, `library_apply`, `library_detach`), nor those that read the library or
  where its items are used across the studio's projects (`library_list`, `library_get`, `library_uses`)
  (`RECIPE_REFUSED_TOOLS` in `packages/shared/src/agents/recipes.ts`). A recipe runs as a job, and a job does not carry
  the studio-level permissions of whoever started it (the library's `publish` and `manage`, and which projects it may
  read): the library would act as the studio, so these are left to the Library page, REST and MCP. A recipe that names
  one is refused with `validation_error` naming the step and the tool ("step 2: recipes may not use library_apply,
  which changes a project from the studio library (…): use the Library page, REST or MCP directly") when it is saved,
  when a run starts and when its job runs (a recipe saved or a job queued before the rule), before any step runs.
  `library_status` may be a step: it reads only the run's project (its `projectId` is that project, as every step's
  is), which the run was allowed to read when it started. No built-in recipe uses a library tool.
- **Running** (`recipe_run`, `POST /api/projects/:id/recipes/:recipeId/run {params}`) checks the steps' tools, the
  parameters, that every step acts on this project, and the caller's role on it against the strongest permission of
  the steps' tools (an approval step needs `project.approve`), then starts a `recipe.run` job (control lane). The job
  runs the steps in order through the same tool handlers as MCP (one registry), as every job does: Rideo on behalf of
  who started it, with progress per step; a step that fails stops the recipe with that step's error, and the job's
  result lists every step's outcome. Recipe runs are audited like the tools they call (approval steps record
  `project.approval`).

## Many things at once

| Tool | REST | What it does |
|---|---|---|
| `batch_variations` | `POST /api/projects/:id/clips/:clipId/variations` `{shotIds?, count}` | 2–4 variations of every shot of a clip (or the listed shots): one `shot.generate` job per take, as `shot_variations` does for one shot |
| `voices_cast` | `POST /api/projects/:id/voices/cast` `{characterIds?, pick?, lock?}` | a `voices.cast` job: voice candidates for every speaking character without a voice ([dialogue](dialogue.md)), then (with `pick`) the first candidate selected and (with `lock`) the voice locked |

## Surfaces

The overview's agent card lists the prompts an agent can use and the **Recipes**: each with its steps, *Run* (a form
for its parameters) and, for studio recipes, *Delete*. Running a recipe shows its job in the jobs panel.

| Surface | REST | MCP |
|---|---|---|
| recipes | `GET /api/recipes`, `POST /api/recipes`, `DELETE /api/recipes/:id` | `recipes_list`, `recipe_create`, `recipe_delete` |
| run | `POST /api/projects/:id/recipes/:recipeId/run` | `recipe_run` |
| prompts | – | `prompts/list`, `prompts/get` |

Logs carry `projectId`, the recipe and the step; `rideo_recipe_steps_total{tool, outcome}` counts the steps run.
