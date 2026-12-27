import { randomUUID } from 'node:crypto'
import { changeKey, meaningByRules, type Meaning } from './meaning.js'
import { similarQuestions, type LibraryItem } from './itemMatch.js'
import type { ReviewRepository, Suggestion } from './reviewRepository.js'
import { judgeWithAi, wordQuestionsWithAi, type AskAi } from './ruleAi.js'
import { editKey, toAskAbout, withSameEdits } from './sameEdit.js'
import { draftSuggestions, isCovered, type JudgedChange, type SuggestionDraft } from './suggest.js'
import type { Tracker } from './tracker.js'
import { TrackingError } from './trackingError.js'
import type { Change } from './types.js'

type Compared = Awaited<ReturnType<Tracker['compare']>>

export interface JudgedComparison extends Omit<Compared, 'changes'> {
  /** `editKey` is shared by the same edit made elsewhere in the document; null when its place decides what it does. */
  changes: readonly (Change & { meaning: Meaning | null; editKey: string | null })[]
  /** How many changes neither the rules nor AI have judged yet. */
  unjudged: number
  canAsk: boolean
}

export interface AcceptRequest {
  question?: string
  clauseText?: string | null
  category?: string
  severity?: string
}

export interface Review {
  /** Two versions, with what each change means. Asks no AI: it shows what is known. */
  compare(guidelineId: string, beforeId: string, afterId: string): Promise<JudgedComparison>
  /** Asks AI about the changes the rules cannot judge, and keeps the answers. One go: without a `problem`, ask again for the rest. */
  explain(guidelineId: string, beforeId: string, afterId: string): Promise<JudgedComparison & { problem: string | null }>
  /** Asks until every change is judged, the AI stops answering, or it takes too long. */
  explainAll(guidelineId: string, beforeId: string, afterId: string): Promise<JudgedComparison & { problem: string | null }>
  /** Works out what could change in the checklist. The undecided suggestions of the newer version are replaced. */
  suggest(guidelineId: string, beforeId: string, afterId: string): Promise<{ suggestions: Suggestion[]; problem: string | null }>
  list(guidelineId: string): Promise<Suggestion[]>
  countPending(): Promise<Map<string, number>>
  accept(guidelineId: string, suggestionId: string, request: AcceptRequest, userId: string): Promise<void>
  reject(guidelineId: string, suggestionId: string, userId: string): Promise<void>
}

export interface ReviewDeps {
  repo: ReviewRepository
  compare: Tracker['compare']
  /** Null when AI is not set up: the rules still work. */
  ask: AskAi | null
  now?: () => Date
}

/** Most entries sent to AI in one go, so that a request is answered in a few minutes and its answers are saved. */
const MAX_ASKED = 60
/** Questions of the checklist shown to AI with each new item, to find the ones that ask the same in other words. */
const MAX_SIMILAR = 8
/** Nobody waits longer for the news of a new version. Well under the time after which its follow-up counts as cut off. */
const MAX_EXPLAINING_MS = 15 * 60_000
const NO_AI = 'AI is not set up on this server, so only clear changes are judged.'
const notAll = (left: number): string => `${left === 1 ? '1 change is' : `${left} changes are`} not judged yet, so some updates may be missing. Ask again to go on.`

const asJudged = (c: Change & { meaning: Meaning | null }): JudgedChange =>
  ({ id: c.id, type: c.type, clause: c.clause, before: c.before?.text ?? null, after: c.after?.text ?? null, parts: c.parts, meaning: c.meaning })

/** The same suggestion about the same texts, whoever worded it. */
const signature = ({ kind, itemId, changes }: SuggestionDraft): string =>
  JSON.stringify([kind, kind === 'add' ? null : itemId, changes.map((c) => [c.before, c.after])])

export function createReview({ repo, compare, ask, now = () => new Date() }: ReviewDeps): Review {
  const running = new Map<string, Promise<unknown>>()

  /** A second request for the same work waits for the first, so that AI is never asked twice. */
  function once<T>(key: string, work: () => Promise<T>): Promise<T> {
    const known = running.get(key) as Promise<T> | undefined
    if (known) return known
    const started = work().finally(() => running.delete(key))
    running.set(key, started)
    return started
  }

  async function judge(guidelineId: string, beforeId: string, afterId: string): Promise<JudgedComparison> {
    const compared = await compare(guidelineId, beforeId, afterId)
    const known = await repo.listMeanings(guidelineId)
    const changes = withSameEdits(compared.changes.map((c) => ({ ...c, meaning: meaningByRules(c) ?? known.get(changeKey(c)) ?? null, editKey: editKey(c) })))
    return { ...compared, changes, unjudged: changes.filter((c) => c.meaning === null).length, canAsk: ask !== null }
  }

  async function explain(guidelineId: string, beforeId: string, afterId: string) {
    const judged = await judge(guidelineId, beforeId, afterId)
    if (judged.unjudged === 0) return { ...judged, problem: null }
    if (!ask) return { ...judged, problem: NO_AI }
    const unclear = new Map(toAskAbout(judged.changes).map((c) => [changeKey(c), { key: changeKey(c), before: c.before?.text ?? null, after: c.after?.text ?? null }]))
    const { found, problem } = await judgeWithAi([...unclear.values()].slice(0, MAX_ASKED), ask)
    if (found.size > 0) await repo.saveMeanings(guidelineId, found)
    return { ...(await judge(guidelineId, beforeId, afterId)), problem }
  }

  async function explainAll(guidelineId: string, beforeId: string, afterId: string) {
    const until = now().getTime() + MAX_EXPLAINING_MS
    let last = await explain(guidelineId, beforeId, afterId)
    for (let left = Infinity; last.unjudged > 0 && last.unjudged < left && now().getTime() < until;) {
      left = last.unjudged
      last = await explain(guidelineId, beforeId, afterId)
    }
    return last
  }

  async function wordQuestions(drafts: readonly SuggestionDraft[], items: readonly LibraryItem[]): Promise<{ drafts: SuggestionDraft[]; problem: string | null }> {
    const texts = (side: 'before' | 'after', draft: SuggestionDraft) => draft.changes.flatMap((c) => c[side] ?? []).join('\n') || null
    const entries = drafts.flatMap((draft, i) =>
      draft.kind === 'remove' ? [] : [{ key: String(i), question: draft.oldQuestion, before: texts('before', draft), after: texts('after', draft),
        ...(draft.kind === 'add' ? { similar: similarQuestions(draft.clauseText ?? '', items, MAX_SIMILAR) } : {}) }])
    if (!ask || entries.length === 0) return { drafts: [...drafts], problem: null }
    const { found, problem } = await wordQuestionsWithAi(entries.slice(0, MAX_ASKED), ask)
    return {
      problem,
      drafts: drafts.flatMap((draft, i) => {
        const worded = found.get(String(i))
        if (worded === undefined) return [draft]
        return worded.isNeedless ? [] : [{ ...draft, question: worded.question, writtenBy: 'ai' as const }]
      }),
    }
  }

  async function undecidedOf(guidelineId: string, drafts: readonly SuggestionDraft[]): Promise<SuggestionDraft[]> {
    const decided = new Set((await repo.listSuggestions(guidelineId)).filter((s) => s.status !== 'pending').map(signature))
    return drafts.filter((draft) => !decided.has(signature(draft)))
  }

  async function suggest(guidelineId: string, beforeId: string, afterId: string) {
    const { changes, unjudged, problem } = await explain(guidelineId, beforeId, afterId)
    const items = await repo.listItems(guidelineId)
    const undecided = await undecidedOf(guidelineId, draftSuggestions(changes.map(asJudged), items))
    const worded = await wordQuestions(undecided, items)
    // AI takes a while. What was decided in the meantime is left out too.
    const suggestions = (await undecidedOf(guidelineId, worded.drafts)).map((draft): Suggestion => ({
      ...draft, id: randomUUID(), guidelineId, versionId: afterId, status: 'pending', decidedBy: null, decidedAt: null, createdAt: now().toISOString(),
    }))
    await repo.replacePending(afterId, suggestions)
    return { suggestions, problem: problem ?? worded.problem ?? (unjudged > 0 ? notAll(unjudged) : null) }
  }

  async function pendingOf(guidelineId: string, suggestionId: string): Promise<Suggestion> {
    const found = (await repo.listSuggestions(guidelineId)).find((s) => s.id === suggestionId)
    if (!found) throw new TrackingError(404, 'This suggestion does not exist any more. Reload the page.')
    if (found.status !== 'pending') throw new TrackingError(409, 'Someone already decided on this suggestion. Reload the page.')
    return found
  }

  /** The suggestion was written for the item as it was then. */
  async function assertUnchanged({ guidelineId, itemId, oldQuestion, oldClauseText }: Suggestion): Promise<void> {
    const item = (await repo.listItems(guidelineId)).find((i) => i.itemId === itemId)
    if (!item) throw new TrackingError(409, 'This checklist item is no longer in the library, so there is nothing to change. Choose "Leave as it is".')
    if (item.itemDescription !== oldQuestion || item.verbatimClauseText !== oldClauseText) {
      throw new TrackingError(409, 'This checklist item was changed after the suggestion was written. Open the comparison and suggest the updates again.')
    }
  }

  async function assertNotCovered({ guidelineId, clauseText }: Suggestion): Promise<void> {
    if (isCovered(clauseText ?? '', await repo.listItems(guidelineId))) throw new TrackingError(409, 'The checklist already has an item with this text. Choose "Leave as it is".')
  }

  /** The library shows items by category, so an item in a category it does not list would be nowhere to be seen. */
  async function listCategory(guidelineId: string, category: string): Promise<void> {
    const listed = await repo.listCategories(guidelineId)
    if (!listed.includes(category)) await repo.saveCategories(guidelineId, [...listed, category])
  }

  /** Only tidies up: the decision is carried out already. */
  async function dropIfEmpty(guidelineId: string, category: string): Promise<void> {
    try {
      if ((await repo.listItems(guidelineId)).some((i) => i.category === category)) return
      await repo.saveCategories(guidelineId, (await repo.listCategories(guidelineId)).filter((c) => c !== category))
    } catch (err) {
      console.error('[guideline-tracking] An empty category was not removed:', err instanceof Error ? err.message : err)
    }
  }

  async function carryOut(s: Suggestion, itemId: string, final: Required<Pick<AcceptRequest, 'category' | 'severity'>> & { question: string; clauseText: string | null }): Promise<void> {
    if (s.kind === 'remove') return repo.deleteItem(s.guidelineId, itemId)
    await listCategory(s.guidelineId, final.category)
    const fields = { itemDescription: final.question, verbatimClauseText: final.clauseText, category: final.category, severity: final.severity }
    if (s.kind === 'edit') return repo.patchItem(s.guidelineId, itemId, fields)
    return repo.addItem(s.guidelineId, { itemId, ...fields, reference: s.reference, itemName: null, helpText: null, answerOptions: null })
  }

  return {
    compare: judge,
    explain: (guidelineId, beforeId, afterId) => once(`explain ${guidelineId} ${beforeId} ${afterId}`, () => explain(guidelineId, beforeId, afterId)),
    explainAll: (guidelineId, beforeId, afterId) => once(`explain all ${guidelineId} ${beforeId} ${afterId}`, () => explainAll(guidelineId, beforeId, afterId)),
    suggest: (guidelineId, beforeId, afterId) => once(`suggest ${guidelineId} ${beforeId} ${afterId}`, () => suggest(guidelineId, beforeId, afterId)),
    list: repo.listSuggestions,
    countPending: repo.countPending,

    async accept(guidelineId, suggestionId, request, userId) {
      const suggestion = await pendingOf(guidelineId, suggestionId)
      await (suggestion.kind === 'add' ? assertNotCovered(suggestion) : assertUnchanged(suggestion))
      const question = request.question ?? suggestion.question ?? ''
      if (suggestion.kind !== 'remove' && question.trim() === '') throw new TrackingError(400, 'Write the question of the checklist item.')
      const itemId = suggestion.itemId ?? randomUUID()
      const final = {
        question, clauseText: request.clauseText === undefined ? suggestion.clauseText : request.clauseText,
        category: request.category ?? suggestion.category, severity: request.severity ?? suggestion.severity,
      }
      const texts = suggestion.kind === 'remove' ? {} : { question, clauseText: final.clauseText }
      const isOurs = await repo.decide(suggestionId, { status: 'accepted', decidedBy: userId, decidedAt: now().toISOString(), ...texts })
      if (!isOurs) throw new TrackingError(409, 'Someone already decided on this suggestion. Reload the page.')
      try {
        await carryOut(suggestion, itemId, final)
      } catch (err) {
        await repo.reopen(suggestionId)
        throw err
      }
      if (suggestion.kind === 'add') await repo.linkItem(suggestionId, itemId)
      else await dropIfEmpty(guidelineId, suggestion.category)
    },

    async reject(guidelineId, suggestionId, userId) {
      await pendingOf(guidelineId, suggestionId)
      if (!(await repo.decide(suggestionId, { status: 'rejected', decidedBy: userId, decidedAt: now().toISOString() }))) {
        throw new TrackingError(409, 'Someone already decided on this suggestion. Reload the page.')
      }
    },
  }
}
