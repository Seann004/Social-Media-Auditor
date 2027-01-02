export type ConfidenceLevel = 'high' | 'medium' | 'low'

/** Lowest score of each level. Anything below the medium limit, or without a score, is low. */
export const LEVEL_LIMITS = { high: 0.8, medium: 0.5 } as const

export function levelOf(score: number | null): ConfidenceLevel {
  if (score === null || !Number.isFinite(score)) return 'low'
  if (score >= LEVEL_LIMITS.high) return 'high'
  if (score >= LEVEL_LIMITS.medium) return 'medium'
  return 'low'
}
