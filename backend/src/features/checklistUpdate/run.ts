import { randomUUID } from 'node:crypto'
import type { ClaudeCallDeps } from '../evidence/claudeCall.js'
import { DEFAULT_CLAUDE_MODEL } from '../evidence/config.js'
import { costUsd } from '../generator/config.js'
import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import type { Draft } from '../guidelineTracking/checklistVersions.js'
import { compareDocuments } from '../guidelineTracking/compare.js'
import { isCovered, shared, clauseBody } from '../guidelineTracking/itemMatch.js'
import { meaningByRules } from '../guidelineTracking/meaning.js'
import type { Change, PdfText } from '../guidelineTracking/types.js'
import { applyDecisions, type JudgedPlace } from './applyDecisions.js'
import { judgeChanges, type ChangeJudgement } from './judgeChanges.js'
import { judgeQuestions, type QuestionAnswer } from './judgeQuestions.js'
import { writeNewQuestions } from './newQuestions.js'
import { createTextIndex, locateQuestions, mostAlike, type TextIndex } from './places.js'
import { sortQuestions } from './sortQuestions.js'
import type { Tokens, UpdateResult } from './types.js'

export interface UpdateInput extends Draft {
  before: PdfText
  after: PdfText
  apiKey: string
  model?: string
  signal?: AbortSignal
}

const NO_TOKENS: Tokens = { inputTokens: 0, outputTokens: 0 }

/** Changes that fixed rules can tell are only wording need no AI. */
function ruledChanges(changes: readonly Change[]): Map<number, ChangeJudgement> {
  return new Map(changes.flatMap((change) => {
    const meaning = meaningByRules(change)
    return meaning?.direction === 'same' ? [[change.id, { outcome: 'wording', reason: meaning.reason, itemIds: [], requirements: [] }] as const] : []
  }))
}

/** Text that is new here, but that the checklist quotes already: no second question. */
function coveredByQuotes(change: Change, judgement: ChangeJudgement, items: readonly VersionItem[]): ChangeJudgement {
  const text = change.after?.text ?? ''
  if (judgement.outcome !== 'new_requirement' || change.type !== 'added' || !isCovered(text, items)) return judgement
  const own = items.filter((item) => shared(text, clauseBody(item.verbatimClauseText)) > 0.5).map((item) => item.itemId)
  return { outcome: 'covered', reason: 'The checklist has a question about this text already.', itemIds: own, requirements: [] }
}

interface ToJudge {
  items: readonly VersionItem[]
  places: ReturnType<typeof locateQuestions>
  sorted: ReturnType<typeof sortQuestions>
  ruled: ReadonlyMap<number, ChangeJudgement>
  judgements: ReadonlyMap<number, ChangeJudgement>
  beforeText: TextIndex
  afterText: TextIndex
}

/** The questions Claude must look at: their own clause changed, or a change was said to concern them. */
function questionsToJudge({ items, places, sorted, ruled, judgements, beforeText, afterText }: ToJudge) {
  const named = new Map<string, number[]>()
  for (const [id, { outcome, itemIds }] of judgements) if (outcome === 'changes_question') for (const itemId of itemIds) named.set(itemId, [...named.get(itemId) ?? [], id])
  const touched = new Map(sorted.toJudge.filter((q) => q.changeIds.some((id) => !ruled.has(id))).map((q) => [q.item.itemId, q]))
  const onlyWording = sorted.toJudge.filter((q) => !touched.has(q.item.itemId) && !named.has(q.item.itemId))
  const judged = items.flatMap((item): JudgedPlace[] => {
    const own = sorted.toJudge.find((q) => q.item.itemId === item.itemId)
    if (!touched.has(item.itemId) && !named.has(item.itemId)) return []
    const place = places.get(item.itemId) ?? null
    const passage = own ? own.after : place && mostAlike(afterText, beforeText.words.slice(place.from, place.to + 1).flat())
    return [{ item, before: place, after: passage, changeIds: [...new Set([...own?.changeIds ?? [], ...named.get(item.itemId) ?? []])] }]
  })
  return { judged, onlyWording }
}

/** Updates a checklist from what changed between two editions. Rejects with a WholeDocumentError when Claude fails. */
export async function runUpdate(input: UpdateInput, deps: ClaudeCallDeps & { newId?: () => string } = {}): Promise<{ draft: Draft; result: UpdateResult }> {
  const { items, categories, before, after } = input
  const claude = { apiKey: input.apiKey, model: input.model ?? DEFAULT_CLAUDE_MODEL, ...(input.signal === undefined ? {} : { signal: input.signal }) }
  const { changes } = await compareDocuments(before, after)
  const [beforeText, afterText] = [createTextIndex(before), createTextIndex(after)]
  const places = locateQuestions(items, beforeText)
  const sorted = sortQuestions({ items, before: places, beforeText, afterText, changes })

  const ruled = ruledChanges(changes)
  const open = changes.filter((c) => !ruled.has(c.id))
  const looked = open.length > 0 ? await judgeChanges({ ...claude, changes: open, items, categories }, deps) : { judgements: new Map<number, ChangeJudgement>(), ...NO_TOKENS }
  const judgements = new Map([...ruled, ...[...looked.judgements].map(([id, j]) => [id, coveredByQuotes(changes.find((c) => c.id === id)!, j, items)] as const)])

  const { judged, onlyWording } = questionsToJudge({ items, places, sorted, ruled, judgements, beforeText, afterText })
  const byId = new Map(changes.map((c) => [c.id, c]))
  const asked = judged.length > 0
    ? await judgeQuestions({ ...claude, questions: judged.map((j) => ({ item: j.item, oldClause: j.before?.text ?? null, newClause: j.after?.text ?? null, changes: j.changeIds.map((id) => byId.get(id)!) })) }, deps)
    : { answers: new Map<string, QuestionAnswer>(), ...NO_TOKENS }

  const wanted = [...judgements].flatMap(([id, j]) => (j.outcome === 'new_requirement' || j.outcome === 'changes_question' ? j.requirements.map((requirement) => ({ change: byId.get(id)!, requirement })) : []))
    .filter(({ change }) => change.after !== null)
  const fresh = await writeNewQuestions({ ...claude, wanted }, deps)

  const wording = new Map(onlyWording.map((q): [string, QuestionAnswer] => [q.item.itemId, { decision: 'same', reason: 'Only the wording of the clause changed.', changeIds: [...q.changeIds] }]))
  const inJudged = new Set(judged.map((j) => j.item.itemId))
  const { draft, questions, outcomes } = applyDecisions({
    items, categories, changes, judgements, fresh,
    settled: sorted.settled.filter((s) => !inJudged.has(s.item.itemId)),
    judged: [...judged, ...onlyWording],
    answers: new Map([...asked.answers, ...wording]),
    newId: deps.newId ?? randomUUID,
  })
  const inputTokens = looked.inputTokens + asked.inputTokens + fresh.inputTokens
  const outputTokens = looked.outputTokens + asked.outputTokens + fresh.outputTokens
  return { draft, result: { questions, outcomes, inputTokens, outputTokens, costUsd: costUsd(inputTokens, outputTokens) } }
}
