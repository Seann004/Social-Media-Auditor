import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'

/** What changed in the guideline, as shown for a reason. The id is the change's on the Compare page. */
export interface EvidenceChange {
  id: number
  before: string | null
  after: string | null
  pageBefore: number | null
  pageAfter: number | null
}

/** clause_updated: the same clause under another number or on another page. */
export type QuestionKind = 'same' | 'clause_updated' | 'changed' | 'new' | 'remove'

/** waiting, removed and kept: a suggested removal before and after an admin decided. */
export type Decision = 'applied' | 'undone' | 'waiting' | 'removed' | 'kept'

export interface QuestionDecision {
  itemId: string
  kind: QuestionKind
  /** The question before. Null for a new one. */
  was: VersionItem | null
  /** The question as the update left it. Null for a suggested removal. */
  now: VersionItem | null
  reason: string | null
  changes: EvidenceChange[]
  decision: Decision
  /** Claude gave no clear answer: it stayed as it was, but nobody checked it. */
  notJudged?: true
}

/** What became of a guideline change. */
export type Outcome = 'wording' | 'not_a_rule' | 'covered' | 'changes_question' | 'new_requirement' | 'not_judged'

export interface ChangeOutcome {
  change: EvidenceChange
  outcome: Outcome
  reason: string | null
  /** The questions it is about. */
  itemIds: string[]
}

export interface UpdateResult {
  questions: QuestionDecision[]
  outcomes: ChangeOutcome[]
  costUsd: number
  inputTokens: number
  outputTokens: number
}

export interface Tokens {
  inputTokens: number
  outputTokens: number
}
