// Pure rules for a suggestion card and the answer buttons (spec 9.4). No store access, no mutation.
import type { ChecklistItemStatus } from '../../types'
import type { AnswerStatus, DecisionView, SuggestedResult } from './types'

export type CardState =
  | 'no_suggestion'
  | 'pending'
  | 'agrees'
  | 'disagrees'
  | 'accepted'
  | 'overridden'
  | 'new_differs'
  | 'filled'

export type ResponseAction = { action: 'save' | 'accept' | 'override'; suggestionId?: string }

export type Provenance =
  | { kind: 'manual' }
  | { kind: 'filled'; on: string }
  | { kind: 'accepted'; suggested: SuggestedResult | null }
  | { kind: 'overridden'; suggested: SuggestedResult | null; final: AnswerStatus; reason: string }

/** Just what the rules need from a suggestion. */
export interface SuggestionRef {
  id: string
  suggestedResult: SuggestedResult | null
}

type CurrentStatus = ChecklistItemStatus | undefined

// Mirrors toAnswerStatus in backend/src/features/evidence/types.ts
const ANSWER_STATUS: Readonly<Record<SuggestedResult, AnswerStatus>> = {
  yes: 'compliant',
  no: 'non_compliant',
  partially: 'partially',
  not_applicable: 'not_applicable',
}

export const RESULT_LABEL: Readonly<Record<AnswerStatus, string>> = {
  compliant: 'Yes',
  non_compliant: 'No',
  partially: 'Partially',
  not_applicable: 'N/A',
}

export function toAnswerStatus(result: SuggestedResult): AnswerStatus {
  return ANSWER_STATUS[result]
}

/** The answer buttons' value, or undefined when the item has no answer yet. */
function answerOf(status: CurrentStatus): AnswerStatus | undefined {
  return status === undefined || status === 'needs_review' || status === 'not_started' ? undefined : status
}

/** True while the AI's answer is the only one: nobody has kept, changed or added to it. */
export function isFilledByAi(rows: readonly { filledByAi?: boolean }[]): boolean {
  return rows.length > 0 && rows.every((r) => r.filledByAi === true)
}

/** `on`: the day of the answer, as "2026-12-26" or a full time. */
export function filledText(on: string): string {
  const date = new Date(on.length === 10 ? `${on}T00:00:00` : on)
  return `Filled in by AI · ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
}

/** The AI's own mark isn't a person's decision. Once the answer is a person's, it says nothing about it. */
const byAPerson = (decision: DecisionView | null): DecisionView | null => (decision?.origin === 'auto_fill' ? null : decision)

/** The suggestion a decision is made on: the current one when it has a result, else the one an earlier decision was made on. */
export function decisionTarget(suggestion: SuggestionRef | null, decision: DecisionView | null): SuggestionRef | null {
  if (suggestion && suggestion.suggestedResult !== null) return suggestion
  return decision ? { id: decision.suggestionId, suggestedResult: decision.suggestedResult } : null
}

export function suggestionState(input: {
  suggestion: SuggestionRef | null
  decision: DecisionView | null
  currentStatus: CurrentStatus
  /** The answer is the AI's own. */
  isFilled?: boolean
}): CardState {
  if (input.isFilled) return 'filled'
  const { suggestion } = input
  const decision = byAPerson(input.decision)
  if (!suggestion || suggestion.suggestedResult === null) return 'no_suggestion'
  const answer = answerOf(input.currentStatus)
  const ownDecision = decision !== null && decision.suggestionId === suggestion.id
  // A decision on this suggestion counts only while the answer is still the one it made.
  if (decision && ownDecision && decision.finalResult === answer) return decision.decision
  if (answer === undefined) return 'pending'
  const matches = answer === toAnswerStatus(suggestion.suggestedResult)
  if (decision && !ownDecision) return matches ? 'agrees' : 'new_differs'
  return matches ? 'agrees' : 'disagrees'
}

export function responseAction(input: {
  suggestion: SuggestionRef | null
  decision: DecisionView | null
  currentStatus: CurrentStatus
  clicked: ChecklistItemStatus
  /** The answer is the AI's own: clicking it keeps it. */
  isFilled?: boolean
}): ResponseAction {
  const { suggestion, decision, clicked } = input
  if (clicked === 'needs_review' || clicked === 'not_started') return { action: 'save' }

  const target = decisionTarget(suggestion, decision)
  if (!target) return { action: 'save' }

  // Clicking the chosen answer again changes nothing once it was decided on this suggestion. Before that, it decides.
  const decided = byAPerson(decision)
  const isDecided = decided?.suggestionId === target.id && decided.finalResult === clicked
  if (clicked === answerOf(input.currentStatus) && isDecided && !input.isFilled) return { action: 'save' }
  // The backend refuses an override to the suggestion's own result (422), so that click is an accept.
  if (target.suggestedResult !== null && clicked === toAnswerStatus(target.suggestedResult)) return { action: 'accept', suggestionId: target.id }
  return { action: 'override', suggestionId: target.id }
}

export function provenance(input: {
  decision: DecisionView | null
  currentStatus: CurrentStatus
  /** The day the AI filled the answer in, while it is still the AI's. */
  filledOn?: string | null
}): Provenance {
  if (input.filledOn) return { kind: 'filled', on: input.filledOn }
  const decision = byAPerson(input.decision)
  if (!decision || decision.finalResult !== answerOf(input.currentStatus)) return { kind: 'manual' }
  if (decision.decision === 'accepted') return { kind: 'accepted', suggested: decision.suggestedResult }
  return {
    kind: 'overridden',
    suggested: decision.suggestedResult,
    final: decision.finalResult,
    reason: decision.overrideReason ?? '',
  }
}

/** True when the AI marked the suggestion for human review. A suggestion with no result can still be flagged. */
export function isFlagged(suggestion: { flags: readonly unknown[] }): boolean {
  return suggestion.flags.length > 0
}

/** The key the page uses for a category: guideline plus category name, since two guidelines can share a name. */
export function categoryKey(guidelineId: string, category: string): string {
  return `${guidelineId}__${category}`
}

/** Flagged suggestions per categoryKey. Suggestions whose item is not in `items` are not counted. */
export function flaggedCountsByCategory(
  suggestions: Iterable<{ itemId: string; flags: readonly unknown[] }>,
  items: readonly { id: string; guidelineId: string; category: string }[],
): Map<string, number> {
  const keyByItem = new Map(items.map((item) => [item.id, categoryKey(item.guidelineId, item.category)]))
  const counts = new Map<string, number>()
  for (const suggestion of suggestions) {
    const key = keyByItem.get(suggestion.itemId)
    if (key !== undefined && isFlagged(suggestion)) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/** Whether the item has an answer a person gave (not blank, not just flagged for review). */
export function hasAnswer(status: ChecklistItemStatus | undefined): boolean {
  return answerOf(status) !== undefined
}
