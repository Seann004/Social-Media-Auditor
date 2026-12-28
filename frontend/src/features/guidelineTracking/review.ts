import type { ChangeOutcome, ChecklistDraft, ChecklistUpdateJob, QuestionDecision, QuestionKind, VersionQuestion } from './types'

/** Your own questions, added during the review, stand beside what the update did. */
export type ReviewKind = QuestionKind | 'own'
export type ReviewFilter = 'all' | 'not_judged' | QuestionKind

export interface ReviewRow {
  kind: ReviewKind
  /** Null for a question you added yourself. */
  decision: QuestionDecision | null
  /** The question as the draft has it now, or as it was before it was removed. */
  question: VersionQuestion
  isEdited: boolean
}

export const FILTERS: readonly { key: ReviewFilter; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'changed', label: 'Changed' }, { key: 'new', label: 'New' },
  { key: 'remove', label: 'Remove?' }, { key: 'not_judged', label: 'Not judged' }, { key: 'clause_updated', label: 'Clause updated' }, { key: 'same', label: 'Same' },
]

const isSame = (a: VersionQuestion, b: VersionQuestion): boolean =>
  a.itemDescription === b.itemDescription && a.category === b.category && a.severity === b.severity && a.reference === b.reference

/** Every question of the review, in the update's order, with your own ones last. */
export function reviewRows(questions: readonly QuestionDecision[], { items }: Pick<ChecklistDraft, 'items'>): ReviewRow[] {
  const inDraft = new Map(items.map((item) => [item.itemId, item]))
  const known = new Set(questions.map((q) => q.itemId))
  const rows = questions.flatMap((decision): ReviewRow[] => {
    const left = decision.decision === 'undone' ? decision.was ?? decision.now : decision.now ?? decision.was
    const question = inDraft.get(decision.itemId) ?? left
    return question ? [{ kind: decision.kind, decision, question, isEdited: left !== null && !isSame(question, left) }] : []
  })
  return [...rows, ...items.filter((i) => !known.has(i.itemId)).map((question): ReviewRow => ({ kind: 'own', decision: null, question, isEdited: false }))]
}

export const inFilter = (rows: readonly ReviewRow[], filter: ReviewFilter): ReviewRow[] => rows.filter((row) => filter === 'all' || (filter === 'not_judged' ? row.decision?.notJudged === true : row.kind === filter))

export const firstFilter = (rows: readonly ReviewRow[]): ReviewFilter => FILTERS.find(({ key }) => key !== 'all' && inFilter(rows, key).length > 0)?.key ?? 'all'

/** Whether the checklist still differs through this question, or it still has to be decided. */
const isLeft = ({ kind, decision }: ReviewRow): boolean =>
  decision?.decision === 'waiting' || decision?.decision === 'removed' || (decision?.decision === 'applied' && kind !== 'same')

/** What an undo costs besides the change itself, when that is worth asking about first. */
export function undoWarning(rows: readonly ReviewRow[], itemId: string): string | null {
  const own = rows.find((row) => row.question.itemId === itemId)
  const others = rows.filter((row) => row !== own && isLeft(row)).length
  const lines = [
    own?.isEdited ? 'Your own edit of this question is lost.' : '',
    others === 0 ? 'This is the last change of the update. Undoing it ends the review, and a new update is paid for again.' : '',
  ].filter(Boolean)
  return lines.length > 0 ? lines.join(' ') : null
}

/** The guideline changes no question came from, the ones Claude did not judge first. */
export function withoutQuestion({ questions, outcomes }: NonNullable<ChecklistUpdateJob['result']>): ChangeOutcome[] {
  const used = new Set(questions.flatMap((q) => q.changes.map((c) => c.id)))
  const left = outcomes.filter(({ outcome, change }) => (outcome !== 'changes_question' && outcome !== 'new_requirement') || !used.has(change.id))
  return [...left.filter((o) => o.outcome === 'not_judged'), ...left.filter((o) => o.outcome !== 'not_judged')]
}

export const undecided = (job: ChecklistUpdateJob | null): number => job?.result?.questions.filter((q) => q.decision === 'waiting').length ?? 0

export const price = (usd: number | null): string | null => (usd === null ? null : `$${usd.toFixed(2)}`)
