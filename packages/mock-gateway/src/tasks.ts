import { createHash, randomBytes } from 'node:crypto';
import type { Modality } from './models';

export type TaskStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired';

/** What a task makes: media, speech or a voice. */
export type TaskModality = Modality | 'voice';

export interface TaskOutput {
  uri: string;
  mime_type?: string;
  cover_uri?: string;
  revised_prompt?: string;
  duration_seconds?: number;
  /** When each word is spoken (speech asked for with `timestamps: "word"`). */
  words?: { text: string; start_seconds: number; end_seconds: number }[];
}

export interface TaskRecord {
  id: string;
  object: TaskModality;
  model: string;
  status: TaskStatus;
  /** Voices: how it was made, its name and a sample of it. */
  kind?: 'designed' | 'cloned';
  name?: string;
  preview?: TaskOutput;
  outputs?: TaskOutput[];
  usage?: Record<string, number>;
  metadata?: Record<string, unknown>;
  error?: { code: string; message: string };
  lyrics?: string;
  created_at: string;
  completed_at?: string;
  owner: string;
}

export interface RunResult {
  outputs?: TaskOutput[];
  usage?: Record<string, number>;
  lyrics?: string;
  preview?: TaskOutput;
}

export interface NewTask {
  modality: TaskModality;
  model: string;
  owner: string;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
  body: unknown;
  run: () => Promise<RunResult>;
  /** An id of the caller's (a voice's says its pitch). */
  id?: string;
  voice?: { kind: 'designed' | 'cloned'; name: string };
}

const PREFIX: Record<TaskModality, string> = {
  image: 'img',
  video: 'vid',
  music: 'mus',
  audio: 'aud',
  voice: 'voice',
};
/** The path of each kind of task under `/v1`. */
export const TASK_PATH: Record<TaskModality, string> = {
  image: 'images',
  video: 'videos',
  music: 'music',
  audio: 'audio',
  voice: 'voices',
};

export class TaskError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Async task lifecycle shared by every kind of task: pending → running → terminal, with idempotency. */
export class TaskStore {
  /** The request body of every task by id (for tests). */
  readonly requests = new Map<string, unknown>();
  private readonly tasks = new Map<string, TaskRecord>();
  private readonly idempotency = new Map<string, { fingerprint: string; taskId: string }>();
  readonly created: TaskRecord[] = [];

  constructor(private readonly latencyMs: number) {}

  fingerprint(body: unknown): string {
    return createHash('sha256').update(JSON.stringify(body)).digest('hex');
  }

  /** Returns the replayed task, 'conflict', or null when the key is new. */
  replay(owner: string, key: string | undefined, body: unknown): TaskRecord | 'conflict' | null {
    if (!key) return null;
    const hit = this.idempotency.get(`${owner}:${key}`);
    if (!hit) return null;
    if (hit.fingerprint !== this.fingerprint(body)) return 'conflict';
    return this.tasks.get(hit.taskId) ?? null;
  }

  create(opts: NewTask): TaskRecord {
    const id = opts.id ?? `${PREFIX[opts.modality]}_${randomBytes(10).toString('hex')}`;
    const task: TaskRecord = {
      id,
      object: opts.modality,
      model: opts.model,
      status: 'pending',
      ...opts.voice,
      metadata: opts.metadata ?? {},
      created_at: new Date().toISOString(),
      owner: opts.owner,
    };
    this.tasks.set(id, task);
    this.created.push(task);
    // Tests read what Rideo asked for (never part of the public task).
    this.requests.set(id, opts.body);
    if (opts.idempotencyKey) {
      this.idempotency.set(`${opts.owner}:${opts.idempotencyKey}`, {
        fingerprint: this.fingerprint(opts.body),
        taskId: id,
      });
    }
    setTimeout(() => {
      task.status = 'running';
      setTimeout(() => {
        opts
          .run()
          .then((r) => {
            task.outputs = r.outputs;
            task.usage = r.usage;
            if (r.lyrics) task.lyrics = r.lyrics;
            if (r.preview) task.preview = r.preview;
            task.status = 'succeeded';
          })
          .catch((err: unknown) => {
            task.status = 'failed';
            task.error =
              err instanceof TaskError
                ? { code: err.code, message: err.message }
                : {
                    code: 'upstream_error',
                    message: err instanceof Error ? err.message.slice(0, 500) : 'failed',
                  };
          })
          .finally(() => {
            task.completed_at = new Date().toISOString();
          });
      }, this.latencyMs / 2);
    }, this.latencyMs / 2);
    return task;
  }

  get(id: string): TaskRecord | undefined {
    return this.tasks.get(id);
  }

  /** The voices made here, oldest first. */
  voices(): TaskRecord[] {
    return [...this.tasks.values()].filter((t) => t.object === 'voice');
  }

  /** Drops the voices, and the keys that would answer with them. */
  forgetVoices(): void {
    const gone = new Set(this.voices().map((t) => t.id));
    for (const id of gone) this.tasks.delete(id);
    for (const [key, { taskId }] of this.idempotency) if (gone.has(taskId)) this.idempotency.delete(key);
  }
}

export function etagOf(resource: Record<string, unknown>): string {
  return `"${createHash('sha1').update(JSON.stringify(resource)).digest('hex')}"`;
}

/** What the create answered, and answers again to the same `Idempotency-Key`: the task before it ran. */
export function createdTask(task: TaskRecord, baseUrl: string): Record<string, unknown> {
  const { outputs, usage, error, lyrics, preview, completed_at, ...made } = task;
  return publicTask({ ...made, status: 'pending' }, baseUrl);
}

export function publicTask(task: TaskRecord, baseUrl: string): Record<string, unknown> {
  const { owner: _owner, ...rest } = task;
  return { ...rest, links: { self: `${baseUrl}/v1/${TASK_PATH[task.object]}/${task.id}` } };
}
