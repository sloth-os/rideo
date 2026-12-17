/** The real-model suite's ports (e2e/real/stack.ts), apart from the mock suite's (e2e/support/ports.ts). */
export const REAL_PORT = Number(process.env.RIDEO_REAL_PORT ?? 8827);

export const REAL_PORTS = {
  /** The studio. */
  studio: REAL_PORT,
  /** mm-gateway, when the suite starts it. */
  gateway: REAL_PORT + 1,
} as const;

/** The real Freesound suite's ports (e2e/real/freesound/stack.ts), beside the real-model suite's. */
export const FREESOUND_PORTS = {
  studio: REAL_PORT + 2,
  gateway: REAL_PORT + 3,
} as const;
