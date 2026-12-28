import { sectionKey } from '../generator/numbering.js'
import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import type { Draft } from '../guidelineTracking/checklistVersions.js'
import type { Change } from '../guidelineTracking/types.js'
import type { ChangeJudgement } from './judgeChanges.js'
import type { QuestionAnswer } from './judgeQuestions.js'
import type { NewQuestions } from './newQuestions.js'
import { quoteOf, type Place } from './places.js'
import { movedReference, type SettledQuestion } from './sortQuestions.js'
import type { ChangeOutcome, EvidenceChange, QuestionDecision } from './types.js'

/** Turns the answers into the draft, and into the reasons that an admin reads. */

export interface JudgedPlace {
  item: VersionItem
  before: Place | null
  after: Place | null
  changeIds: readonly number[]
}

export interface DecisionInput {
  items: readonly VersionItem[]
  categories: readonly string[]
  changes: readonly Change[]
  settled: readonly SettledQuestion[]
  /** The settled questions whose clause was not found. */
  notFound: readonly string[]
  judged: readonly JudgedPlace[]
  answers: ReadonlyMap<string, QuestionAnswer>
  judgements: ReadonlyMap<number, ChangeJudgement>
  fresh: Pick<NewQuestions, 'questions' | 'repeated' | 'missing'>
  newId: () => string
}

const NOT_ANSWERED = 'Claude gave no answer about this change.'
const NOT_CLEAR = 'Claude gave no clear decision about the question. Please look at it yourself.'
const NO_QUESTION = 'Claude wrote no question for this. Please look at it yourself.'
const NOT_SHOWN = 'Claude kept the question, but did not show that it asks for this. Please look at it yourself.'
const NOT_FOUND = 'Its clause was not found in the older PDF. Claude named no change that is about it.'

export const evidenceOf = ({ id, before, after }: Change): EvidenceChange => ({
  id, before: before?.text ?? null, after: after?.text ?? null, pageBefore: before?.page ?? null, pageAfter: after?.page ?? null,
})

/** The new clause under the headings that the checklist puts above it. */
function withClause(item: VersionItem, text: string | null): string | null {
  if (text === null) return item.verbatimClauseText
  const headings = (item.verbatimClauseText ?? '').split(/\r?\n/).filter((line) => line.includes('->'))
  return [...headings, text].join('\n')
}

/** Claude may call a question "changed" and give the same one back: only its clause is new then. */
const asksTheSame = (item: VersionItem, { question, itemName, helpText, answerOptions, severity }: Extract<QuestionAnswer, { decision: 'changed' }>): boolean =>
  question === item.itemDescription.trim() && [[itemName, item.itemName], [helpText, item.helpText], [answerOptions, item.answerOptions], [severity, item.severity]].every(([given, own]) => !given || given === own)

function decideJudged({ item, before, after, changeIds }: JudgedPlace, answer: QuestionAnswer | undefined, changes: ReadonlyMap<number, EvidenceChange>): QuestionDecision {
  const evidence = (answer?.changeIds ?? changeIds).flatMap((id) => changes.get(id) ?? [])
  const base = { itemId: item.itemId, was: item, reason: answer?.reason ?? NOT_CLEAR, changes: evidence, decision: 'applied' as const }
  if (!answer) return { ...base, kind: 'same', now: item, notJudged: true }
  if (answer.decision === 'remove') return { ...base, kind: 'remove', now: null, decision: 'waiting' }
  const moved = { ...item, reference: movedReference(item.reference, before?.clause ?? null, after?.clause ?? null) }
  if (answer.decision === 'same' || asksTheSame(item, answer)) {
    // A checklist without a quote keeps none.
    const now = quoteOf(item) === '' ? moved : { ...moved, verbatimClauseText: withClause(item, after?.text ?? null) }
    return { ...base, kind: after ? 'clause_updated' : 'same', now }
  }
  const clause = after?.text ?? evidence.find((c) => c.after !== null)?.after ?? null
  return {
    ...base,
    kind: 'changed',
    now: {
      ...moved,
      itemDescription: answer.question,
      itemName: answer.itemName || item.itemName,
      helpText: answer.helpText || item.helpText,
      answerOptions: answer.answerOptions || item.answerOptions,
      severity: answer.severity ?? item.severity,
      verbatimClauseText: withClause(item, clause),
    },
  }
}

const decideSettled = ({ item, reference, status }: SettledQuestion, isLost: boolean): QuestionDecision =>
  ({ itemId: item.itemId, kind: status, was: item, now: { ...item, reference }, reason: isLost ? NOT_FOUND : null, changes: [], decision: 'applied' })

/** What became of a change, now that its questions are decided. */
function outcomeOf(change: Change, input: DecisionInput, decisions: readonly QuestionDecision[]): ChangeOutcome {
  const judgement = input.judgements.get(change.id)
  const outcome = (kind: ChangeOutcome['outcome'], reason: string | null, itemIds: string[] = []): ChangeOutcome => ({ change: evidenceOf(change), outcome: kind, reason, itemIds })
  const citing = decisions.filter((d) => d.changes.some((c) => c.id === change.id))
  const idsOf = (...kinds: QuestionDecision['kind'][]) => citing.filter((d) => kinds.includes(d.kind)).map((d) => d.itemId)
  const missing = input.fresh.missing.filter((m) => m.changeId === change.id).map((m) => `"${m.statement}"`)
  if (missing.length > 0) {
    // A question that was kept does not answer for the new part.
    const about = idsOf('new', 'changed', 'remove')
    return outcome('not_judged', `Claude wrote no question for this part: ${missing.join(' ')} Please look at it yourself.`, about.length > 0 ? about : judgement?.itemIds)
  }
  if (idsOf('changed', 'remove').length > 0) return outcome('changes_question', judgement?.reason ?? citing[0].reason, idsOf('changed', 'remove', 'new'))
  if (idsOf('new').length > 0) return outcome('new_requirement', judgement?.reason ?? null, idsOf('new'))
  if (!judgement) return outcome('not_judged', NOT_ANSWERED)
  if (judgement.outcome === 'new_requirement') {
    return input.fresh.repeated.has(change.id) ? outcome('covered', 'The same is stated elsewhere, and one new question asks for it.') : outcome('not_judged', NO_QUESTION)
  }
  if (judgement.outcome !== 'changes_question') return outcome(judgement.outcome, judgement.reason, judgement.itemIds)
  const kept = judgement.itemIds.flatMap((id) => { const answer = input.answers.get(id); return answer?.decision === 'same' ? [{ id, reason: answer.reason, isSettled: answer.settled?.includes(change.id) ?? false }] : [] })
  if (kept.length === 0 || kept.length < judgement.itemIds.length) return outcome('not_judged', NOT_CLEAR, judgement.itemIds)
  const [shown] = kept.filter((k) => k.isSettled)
  return shown ? outcome('covered', shown.reason, kept.map((k) => k.id)) : outcome('not_judged', NOT_SHOWN, judgement.itemIds)
}

export function applyDecisions(input: DecisionInput): { draft: Draft; questions: QuestionDecision[]; outcomes: ChangeOutcome[] } {
  const evidence = new Map(input.changes.map((c) => [c.id, evidenceOf(c)]))
  const lost = new Set(input.notFound)
  const byId = new Map<string, QuestionDecision>([
    ...input.settled.map((s) => [s.item.itemId, decideSettled(s, lost.has(s.item.itemId))] as const),
    ...input.judged.map((j) => [j.item.itemId, decideJudged(j, input.answers.get(j.item.itemId), evidence)] as const),
  ])
  const decided = input.items.map((item) => byId.get(item.itemId)!)
  const categories = [...input.categories]
  const added = input.fresh.questions.map(({ item, changeId }): QuestionDecision => {
    const known = categories.find((c) => sectionKey(c) === sectionKey(item.category))
    const category = known ?? (item.category.trim() || 'General')
    if (!categories.includes(category)) categories.push(category)
    const now = { ...item, category, itemId: input.newId() }
    return { itemId: now.itemId, kind: 'new', was: null, now, reason: input.judgements.get(changeId)?.reason ?? null, changes: [evidence.get(changeId)!], decision: 'applied' }
  })
  const questions = [...decided, ...added]
  return {
    // A suggested removal stays until an admin decides.
    draft: { items: questions.flatMap((q) => q.now ?? q.was ?? []), categories },
    questions,
    outcomes: input.changes.map((change) => outcomeOf(change, input, questions)),
  }
}
