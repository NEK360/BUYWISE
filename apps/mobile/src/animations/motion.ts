/** Motion tokens (DESIGN_SYSTEM section 12). Durations in ms. */
export const motion = {
  instant: 0,
  fast: 120,
  base: 220,
  slow: 320,
  theme: 260,
  exit: 160,
  skeletonPeriod: 1200,
} as const;

/** Cubic-bezier control points [x1, y1, x2, y2]. */
export const easing = {
  standard: [0.2, 0, 0, 1] as const,
  emphasis: [0.05, 0.7, 0.1, 1] as const,
  exit: [0.4, 0, 1, 1] as const,
};

export type MotionTokens = { [K in keyof typeof motion]: number };

/** Scales durations to zero when Reduce Motion is enabled (DESIGN_SYSTEM section 12). */
export function durationsFor(reduceMotion: boolean): MotionTokens {
  if (!reduceMotion) return motion;
  return {
    instant: 0,
    fast: 0,
    base: 0,
    slow: 0,
    theme: 0,
    exit: 0,
    skeletonPeriod: 0,
  };
}
