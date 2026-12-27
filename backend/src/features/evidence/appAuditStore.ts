/**
 * How an audit of a whole checklist reads and writes. It works for hours, so the database may be away for a while in between, and
 * the server may stop at any moment: nothing is given up for that, and nothing is stored twice or by half.
 */
import { wasFound } from './appAuditItem.js'
import { fillProvenAnswers } from './autoAnswers.js'
import type { AuditState } from './appAuditPlan.js'
import type { AssessItem } from './assess.js'
import { copyToTwins, type DuplicatePlan } from './duplicateItems.js'
import { pickedItems } from './itemRun.js'
import type { RunPatch } from './repository.js'
import { storeSuggestion } from './runnerAssess.js'
import { copyOf } from './runnerFinish.js'
import { endIfRunGone, logRunProblem, reliably, RunFailure, RunGoneError, updateRunReliably, type RunCtx } from './runnerShared.js'
import type { SuggestedResult, Suggestion } from './types.js'

/** The database didn't answer, however often it was asked. The run stays as it is, and this server's keeper takes it up again. */
export class StoreAway extends Error {
  constructor(cause: unknown) {
    super('The database did not answer', { cause })
  }
}

/** What `read` gives, however often it has to be asked. */
export async function fromStore<T>(ctx: RunCtx, read: () => Promise<T>): Promise<T> {
  try {
    return await reliably(ctx.deps, read)
  } catch (err) {
    if (err instanceof RunGoneError || err instanceof RunFailure) throw err
    await endIfRunGone(ctx)
    throw new StoreAway(err)
  }
}

/** Keeps the audit's progress, with whatever else changes on the run at that moment. */
export async function saveState(ctx: RunCtx, state: AuditState, patch: RunPatch = {}): Promise<void> {
  if (!(await updateRunReliably(ctx, { ...patch, jobState: { ...state } }))) throw new StoreAway(null)
}

/** The whole checklist as it is now, and the items of it that the audit was asked for. */
export async function checklistOf(ctx: RunCtx): Promise<{ items: AssessItem[]; picked: AssessItem[] }> {
  const items = await fromStore(ctx, () => ctx.deps.audit.listChecklistItems(ctx.run.projectId))
  return { items, picked: pickedItems(items, ctx.run.checkedItemIds) }
}

/** The suggestions of the project's last finished run, by item. */
export function earlierAnswers(ctx: RunCtx): Promise<ReadonlyMap<string, Suggestion>> {
  return fromStore(ctx, async () => {
    const last = await ctx.deps.repo.latestResultRun(ctx.run.projectId)
    return new Map((last === null ? [] : await ctx.deps.repo.listSuggestions(last.id)).map((s) => [s.itemId, s]))
  })
}

const NEEDS_A_QUOTE: readonly (SuggestedResult | null)[] = ['yes', 'no', 'partially']

/** Whether the server stopped between the answer and its quotes: one that never had a quote is marked as such. */
const isCutShort = ({ suggestedResult, quotes, flags }: Suggestion): boolean =>
  NEEDS_A_QUOTE.includes(suggestedResult) && quotes.length === 0 && !flags.some((flag) => flag.type === 'missing_evidence')

/** The run's answers. The newest one is removed when it was stored only by half, so that its item is judged again. */
export async function dropCutShort(ctx: RunCtx): Promise<Suggestion[]> {
  const { repo } = ctx.deps
  const answers = await repo.listSuggestions(ctx.run.id)
  const newest = answers.at(-1)
  if (newest === undefined || !isCutShort(newest)) return answers
  await repo.removeSuggestion(newest.id)
  return answers.slice(0, -1)
}

/**
 * Answers the items that are the same requirement as an answered one, those that have no answer yet, with a copy of its answer.
 * One whose own answer was found earlier keeps that when there is nothing to copy. Gives what was stored: one that couldn't be is
 * tried again when the audit ends.
 */
export async function answerTwins(ctx: RunCtx, plan: DuplicatePlan, answer: Suggestion, earlier: ReadonlyMap<string, Suggestion>, isAnswered: (itemId: string) => boolean): Promise<Suggestion[]> {
  const twins = (plan.twinsOf.get(answer.itemId) ?? []).filter((t) => !isAnswered(t.id))
  const own = answer.suggestedResult === null ? twins.map((t) => earlier.get(t.id)).filter(wasFound) : []
  const copied = await copyToTwins(ctx, { ...plan, twinsOf: new Map([[answer.itemId, twins.filter((t) => !own.some((s) => s.itemId === t.id))]]) }, [answer])
  let kept: Suggestion[] = []
  for (const found of own) {
    try {
      const again = await storeSuggestion(ctx, copyOf(ctx, found))
      if (again !== null) kept = [...kept, again]
    } catch (err) {
      await endIfRunGone(ctx)
      logRunProblem(ctx, `Could not keep the earlier answer to item ${found.itemId}`, err)
    }
  }
  return [...copied.created, ...kept]
}

/** Fills in those of these answers that are proven. Gives how many of them stand as the AI's own. */
export async function fillIn({ deps, run }: RunCtx, proven: readonly string[], answers: readonly Suggestion[]): Promise<number> {
  return (await fillProvenAnswers(deps, { projectId: run.projectId, suggestions: answers, proven: new Set(proven) })).length
}

/** The same for all the audit's answers. An auditor may have kept some by now, or submitted them all: these were filled in too. */
export async function fillInAll(ctx: RunCtx, state: AuditState, answers: readonly Suggestion[]): Promise<AuditState> {
  return { ...state, filled: Math.max(state.filled, await fillIn(ctx, state.proven, answers)) }
}

/** Stores the item's answer. A try whose reply got lost on the way may have stored it already, or half of it: it is looked for before the next one. */
export function storeAnswer(ctx: RunCtx, itemId: string, store: () => Promise<Suggestion | null>): Promise<Suggestion | null> {
  let isFirstTry = true
  return reliably(ctx.deps, async () => {
    const there = isFirstTry ? undefined : (await dropCutShort(ctx)).find((s) => s.itemId === itemId)
    isFirstTry = false
    return there ?? store()
  })
}
