import { DocValidationError, type ErrorCode, TimelineOpError } from '@rideo/shared';
import { ZodError } from 'zod';

const STATUS: Record<ErrorCode, number> = {
  validation_error: 422,
  not_found: 404,
  conflict: 409,
  character_not_locked: 409,
  character_locked: 409,
  element_not_locked: 409,
  element_locked: 409,
  consistency_gate: 409,
  gate_unmet: 409,
  timeline_op_invalid: 422,
  gateway_error: 502,
  llm_invalid_output: 502,
  llm_error: 502,
  storage_error: 503,
  media_error: 500,
  unauthorized: 401,
  forbidden: 403,
  cancelled: 409,
  lease_lost: 409,
  consent_required: 422,
  voice_not_locked: 409,
  voice_locked: 409,
  voice_missing: 409,
  tts_unavailable: 422,
  sfx_unavailable: 422,
  isolation_unavailable: 422,
  omni_unavailable: 422,
  segmentation_unavailable: 422,
  performance_unavailable: 422,
  localization_incomplete: 409,
  board_unapprovable: 409,
  feedback_stale: 409,
  review_stale: 409,
  llm_refused: 502,
  setting_locked: 409,
  gateway_not_configured: 409,
  storage_offline: 503,
  desk_state_conflict: 412,
  desk_unavailable: 503,
  desk_failed: 502,
  library_conflict: 412,
  coverage_no_master: 409,
  coverage_cuts_a_figure: 422,
  freesound_unavailable: 422,
  freesound_rate_limited: 429,
  internal_error: 500,
};

/** How a retryable error's job runs again (docs/design/generation-pipeline.md). */
export interface RetryHint {
  /** Wait at least this long before the next run (a provider's `Retry-After`, a paused endpoint). */
  retryAfterMs?: number;
  /** The run never reached its model (the endpoint is paused): it does not count against `maxAttempts`. */
  sparesAttempt?: boolean;
}

/** Domain error with a stable code (REST problem details, MCP errors and job records share it). */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly errors: unknown[] = [],
    readonly retryable = false,
    readonly hint: RetryHint = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.status = STATUS[code];
  }
}

export const notFound = (what: string) => new AppError('not_found', `${what} not found`);
export const conflict = (message: string) => new AppError('conflict', message);
export const invalid = (message: string, errors: unknown[] = []) =>
  new AppError('validation_error', message, errors);

/** A body over a size limit: `validation_error`, answered with 413 (docs/design/director-desk.md#surfaces). */
export function tooLarge(message: string): AppError {
  const err = new AppError('validation_error', message);
  (err as { status: number }).status = 413;
  return err;
}

/** Normalizes any thrown value into an AppError. */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof DocValidationError) return new AppError('validation_error', err.message, err.issues);
  if (err instanceof TimelineOpError)
    return new AppError('timeline_op_invalid', err.message, [{ opIndex: err.opIndex }]);
  if (err instanceof ZodError) {
    return new AppError(
      'validation_error',
      'Request validation failed',
      err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  if (err && typeof err === 'object' && 'name' in err && (err as Error).name === 'AbortError') {
    return new AppError('cancelled', 'Operation cancelled');
  }
  const message = err instanceof Error ? err.message : String(err);
  const retryable =
    typeof err === 'object' && err !== null && 'retryable' in err
      ? Boolean((err as { retryable: unknown }).retryable)
      : false;
  const code =
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code: unknown }).code === 'string' &&
    (err as { code: string }).code in STATUS
      ? (err as { code: ErrorCode }).code
      : 'internal_error';
  // A provider's Retry-After (LlmError) is kept for the job's next run, and a busy provider that made no task spares
  // the run (GatewayHttpError, docs/design/ai-gateway.md#sdk-usage)
  const retryAfterMs = (err as { retryAfterMs?: unknown } | null)?.retryAfterMs;
  const sparesAttempt = (err as { sparesAttempt?: unknown } | null)?.sparesAttempt === true;
  return new AppError(code, message, [], retryable, {
    ...(typeof retryAfterMs === 'number' && retryAfterMs > 0 ? { retryAfterMs } : {}),
    ...(sparesAttempt ? { sparesAttempt } : {}),
  });
}

export function problemDetails(err: AppError, instance?: string) {
  return {
    type: `urn:rideo:problem:${err.code}`,
    title: err.code.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    status: err.status,
    detail: err.message,
    code: err.code,
    ...(instance ? { instance } : {}),
    errors: err.errors,
  };
}
