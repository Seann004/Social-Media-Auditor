import type { AppliedAnswer, EvidenceImage } from './types'

export interface PageUpdate {
  /** New text for the findings box, or undefined to leave it. */
  findings?: string
  /** The deciding auditor's photos after the decision. */
  images: EvidenceImage[]
}

/**
 * What the audit page's own state (findings box, photos) must take from a saved decision.
 * Null findings leave the box alone; an empty text empties it.
 */
export function pageUpdateAfterDecision(answer: AppliedAnswer): PageUpdate {
  return {
    ...(answer.findings !== null ? { findings: answer.findings } : {}),
    images: answer.evidenceImages,
  }
}
