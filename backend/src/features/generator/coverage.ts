/** Which step-one requirements got a check after the review: worked out in code, shown in the quality report. */
import type { Requirement } from './requirements.js'

export interface RequirementCoverage {
  found: number
  withCheck: number
  /** Requirements no check was written for. */
  without: { id: string; statement: string }[]
  /** Requirements with more than one check, which is normal after the review splits one. */
  several: string[]
}

export function matchCoverage(requirements: readonly Requirement[], items: readonly { requirementId?: string }[]): RequirementCoverage {
  const counts = items.reduce((acc, item) => (item.requirementId === undefined ? acc : acc.set(item.requirementId, (acc.get(item.requirementId) ?? 0) + 1)), new Map<string, number>())
  const known = requirements.filter((r) => (counts.get(r.id) ?? 0) > 0)
  return {
    found: requirements.length,
    withCheck: known.length,
    without: requirements.filter((r) => !counts.has(r.id)).map((r) => ({ id: r.id, statement: r.statement })),
    several: known.filter((r) => (counts.get(r.id) ?? 0) > 1).map((r) => r.id),
  }
}
