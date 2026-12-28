import { randomUUID } from 'node:crypto'
import type { ClaudeCallDeps } from '../evidence/claudeCall.js'
import { DEFAULT_CLAUDE_MODEL } from '../evidence/config.js'
import { costUsd } from '../generator/config.js'
import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import type { Draft } from '../guidelineTracking/checklistVersions.js'
import { compareDocuments } from '../guidelineTracking/compare.js'
import { covering } from '../guidelineTracking/itemMatch.js'
import { meaningByRules } from '../guidelineTracking/meaning.js'
import type { Change, PdfText } from '../guidelineTracking/types.js'
import { applyDecisions, type JudgedPlace } from './applyDecisions.js'
import { judgeChanges, type ChangeJudgement } from './judgeChanges.js'
import { judgeQuestions, type QuestionAnswer } from './judgeQuestions.js'
import { writeNewQuestions } from './newQuestions.js'
import { createFollower, type Follower } from './follow.js'
import { createTextIndex, locateQuestions, quoteOf } from './places.js'
import { relatedPassages } from './related.js'
import { findRepeats, judgementOfRepeat } from './repeats.js'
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
  if (judgement.outcome !== 'new_requirement' || change.type !== 'added') return judgement
  const own = covering(change.after?.text ?? '', items).map((item) => item.itemId)
  if (own.length === 0) return judgement
  return { outcome: 'covered', reason: 'The checklist has a question about this text already.', itemIds: own, requirements: [] }
}

interface ToJudge {
  items: readonly VersionItem[]
  places: ReturnType<typeof locateQuestions>
  sorted: ReturnType<typeof sortQuestions>
  ruled: ReadonlyMap<number, ChangeJudgement>
  judgements: ReadonlyMap<number, ChangeJudgement>
  follower: Follower
}

/** The questions Claude must look at: their own clause changed, or a change was said to concern them. */
function questionsToJudge({ items, places, sorted, ruled, judgements, follower }: ToJudge) {
  const named = new Map<string, number[]>()
  for (const [id, { outcome, itemIds }] of judgements) if (outcome === 'changes_question') for (const itemId of itemIds) named.set(itemId, [...named.get(itemId) ?? [], id])
  const touched = new Map(sorted.toJudge.filter((q) => q.changeIds.some((id) => !ruled.has(id))).map((q) => [q.item.itemId, q]))
  const onlyWording = sorted.toJudge.filter((q) => !touched.has(q.item.itemId) && !named.has(q.item.itemId))
  const judged = items.flatMap((item): JudgedPlace[] => {
    const own = sorted.toJudge.find((q) => q.item.itemId === item.itemId)
    if (!touched.has(item.itemId) && !named.has(item.itemId)) return []
    const place = places.get(item.itemId) ?? null
    const passage = own ? own.after : place && follower.follow(place)
    return [{ item, before: place, after: passage, changeIds: [...new Set([...own?.changeIds ?? [], ...named.get(item.itemId) ?? []])] }]
  })
  return { judged, onlyWording }
}

/** Updates a checklist from what changed between two editions. Rejects with a WholeDocumentError when Claude fails. */
export async function runUpdate(input: UpdateInput, deps: ClaudeCallDeps & { newId?: () => string } = {}): Promise<{ draft: Draft; result: UpdateResult }> {
  const { items, categories, before, after } = input
  const claude = { apiKey: input.apiKey, model: input.model ?? DEFAULT_CLAUDE_MODEL, ...(input.signal === undefined ? {} : { signal: input.signal }) }
  const { changes } = await compareDocuments(before, after)
  const beforeText = createTextIndex(before)
  const afterText = createTextIndex(after)
  const follower = createFollower(beforeText, afterText, changes)
  const places = locateQuestions(items, beforeText)
  const sorted = sortQuestions({ items, before: places, changes, follower })

  const ruled = ruledChanges(changes)
  const repeats = findRepeats(changes.filter((c) => !ruled.has(c.id)))
  const open = changes.filter((c) => !ruled.has(c.id) && !repeats.has(c.id))
  const byId = new Map(changes.map((c) => [c.id, c]))
  const looked = open.length > 0 ? await judgeChanges({ ...claude, changes: open, items, categories }, deps) : { judgements: new Map<number, ChangeJudgement>(), ...NO_TOKENS }
  const judgedOnce = new Map([...ruled, ...[...looked.judgements].map(([id, j]) => [id, coveredByQuotes(byId.get(id)!, j, items)] as const)])
  const judgements = new Map([...judgedOnce, ...[...repeats].flatMap(([id, first]) => {
    const own = judgedOnce.get(first)
    return own ? [[id, judgementOfRepeat(byId.get(first)!, own)] as const] : []
  })])

  const { judged, onlyWording } = questionsToJudge({ items, places, sorted, ruled, judgements, follower })
  const asked = judged.length > 0
    ? await judgeQuestions({ ...claude, questions: judged.map((j) => ({ item: j.item, oldClause: j.before?.text ?? null, newClause: j.after?.text ?? null, newPassages: relatedPassages(afterText, `${j.item.itemDescription} ${j.item.itemName ?? ''} ${quoteOf(j.item)}`), changes: j.changeIds.map((id) => byId.get(id)!) })) }, deps)
    : { answers: new Map<string, QuestionAnswer>(), ...NO_TOKENS }

  const besides = judged.flatMap(({ item }) => (asked.answers.get(item.itemId)?.requirements ?? []).map(({ changeId, requirement }) => ({ change: byId.get(changeId)!, requirement: { ...requirement, section: item.category } })))
  const wanted = [...[...judgements].flatMap(([id, j]) => (j.outcome === 'new_requirement' || j.outcome === 'changes_question' ? j.requirements.map((requirement) => ({ change: byId.get(id)!, requirement })) : [])), ...besides]
    .filter(({ change }) => change.after !== null)
  const fresh = await writeNewQuestions({ ...claude, wanted }, deps)

  const wording = new Map(onlyWording.map((q): [string, QuestionAnswer] => [q.item.itemId, { decision: 'same', reason: 'Only the wording of the clause changed.', changeIds: [...q.changeIds] }]))
  const inJudged = new Set(judged.map((j) => j.item.itemId))
  const { draft, questions, outcomes } = applyDecisions({
    items, categories, changes, judgements, fresh,
    settled: sorted.settled.filter((s) => !inJudged.has(s.item.itemId)),
    notFound: changes.length > 0 ? sorted.notFound : [],
    judged: [...judged, ...onlyWording],
    answers: new Map([...asked.answers, ...wording]),
    newId: deps.newId ?? randomUUID,
  })
  const inputTokens = looked.inputTokens + asked.inputTokens + fresh.inputTokens
  const outputTokens = looked.outputTokens + asked.outputTokens + fresh.outputTokens
  return { draft, result: { questions, outcomes, inputTokens, outputTokens, costUsd: costUsd(inputTokens, outputTokens) } }
}
