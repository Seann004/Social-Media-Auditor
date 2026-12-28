/**
 * What app runs and repo runs share: they judge picked checklist items one at a time, stop on the
 * run's time, its token budget or Groq's limit, and end with the items left not checked.
 */
import { OverBudgetError } from './mapCost.js'
import type { AssessItem } from './assess.js'
import type { TokenMeter } from './runnerAssess.js'
import { autoMatchAnswers, carryForward, type StopReason } from './runnerFinish.js'
import { REPORT_FILED_SUMMARY } from './appReportFlow.js'
import {
  categoryKey,
  isGroqLimit,
  isRunGone,
  logRunProblem,
  RunAbortedError,
  RunGoneError,
  updateRunReliably,
  type RunCtx,
} from './runnerShared.js'
import type { Suggestion } from './types.js'

export interface Progress {
  done: number
  stop: StopReason | null
  created: Suggestion[]
}

export interface ItemResult<T = Suggestion> {
  created: T | null
  stop: StopReason | null
}

const plural = (n: number): string => `${n} ${n === 1 ? 'item' : 'items'}`

/** Why a run ended early, as the beginning of a sentence. */
export const WHY_ENDED: Record<Exclude<StopReason, 'report_filed' | 'app_time_limit'>, string> = {
  limit: 'AI limit reached (the daily limit, or the Claude credit is used up)',
  tokens: 'The AI budget for one run was used up',
  timeout: 'The run ran out of time',
  no_account: 'No test account could be used any more',
  stopped: 'Stopped',
  submitted: 'The audit was submitted, so checking ended',
  error: 'Something went wrong, so checking ended',
  lost: 'The server working on it stopped answering',
}

/** The sentence for the summary of a partial app or repo run. `maxUsd`: what an audit of the whole checklist may cost. */
export function appPartialSummary(stop: StopReason | null, unchecked: number, maxUsd?: number): string {
  if (stop === 'report_filed') return unchecked === 0 ? `${REPORT_FILED_SUMMARY}.` : `${REPORT_FILED_SUMMARY}; ${plural(unchecked)} not checked`
  if (stop === 'app_time_limit') return "The app's daily time limit for a test account was reached; run the rest another day"
  if (stop === null) return `${plural(unchecked)} could not be checked`
  const why = stop === 'tokens' && maxUsd !== undefined ? `The limit of $${maxUsd} for one audit was reached` : WHY_ENDED[stop]
  return `${why}; ${plural(unchecked)} not checked`
}

/** The items this run did not assess whose category lost a carried suggestion. */
export function itemIdsOfLostCategories(items: AssessItem[], lostKeys: string[], ownItemIds: ReadonlySet<string>): string[] {
  const lost = new Set(lostKeys)
  return items.filter((i) => !ownItemIds.has(i.id) && lost.has(categoryKey(i))).map((i) => i.id)
}

/** The checklist items the run picked, in checklist order. */
export const pickedItems = (items: AssessItem[], ids: string[]): AssessItem[] => items.filter((i) => ids.includes(i.id))

/** What a failed AI call means: a limit or the run's time stops the run; anything else costs only its item. */
export async function stopForJudgeFailure(ctx: RunCtx, err: unknown, what = 'An item could not be judged'): Promise<StopReason | null> {
  if (err instanceof RunGoneError) throw err
  if (err instanceof OverBudgetError) return 'tokens'
  if (err instanceof RunAbortedError || ctx.signal.aborted) return 'timeout'
  if (isGroqLimit(err)) return 'limit'
  if (await isRunGone(ctx)) throw new RunGoneError()
  logRunProblem(ctx, what, err)
  return null
}

/** Judges one item unless the run's time or token budget (`maxTokens`) is spent first. */
export async function judgeOrStop<T = Suggestion>(
  ctx: RunCtx,
  budget: { meter: TokenMeter; maxTokens: number },
  judge: () => Promise<T | null>,
): Promise<ItemResult<T>> {
  if (ctx.signal.aborted) return { created: null, stop: 'timeout' }
  if (budget.meter.used() >= budget.maxTokens) return { created: null, stop: 'tokens' }
  try {
    return { created: await judge(), stop: null }
  } catch (err) {
    return { created: null, stop: await stopForJudgeFailure(ctx, err) }
  }
}

export const withResult = (progress: Progress, result: ItemResult): Progress => ({
  done: progress.done + 1,
  stop: result.stop,
  created: result.created === null ? progress.created : [...progress.created, result.created],
})

/** Copies the other suggestions forward, lists what has none of its own, and ends the run completed or partial. */
export async function endItemRun(
  ctx: RunCtx,
  items: AssessItem[],
  progress: Progress,
  notChecked: string[],
  meter: TokenMeter,
  anyCapture: boolean,
): Promise<void> {
  const own = new Set(progress.created.map((s) => s.itemId))
  const lostKeys = await carryForward(ctx, items, own, { anyCapture })
  const uncheckedSet = new Set([...notChecked, ...itemIdsOfLostCategories(items, lostKeys, own)])
  const unchecked = items.filter((i) => uncheckedSet.has(i.id))
  await autoMatchAnswers(ctx, progress.created)
  await updateRunReliably(ctx, {
    status: unchecked.length === 0 && progress.stop !== 'report_filed' ? 'completed' : 'partial',
    uncheckedItemIds: unchecked.map((i) => i.id),
    unassessedCategories: [...new Set(unchecked.map(categoryKey))],
    categoriesDone: progress.done,
    tokensUsed: meter.used(),
    currentItemId: null,
    // A sent report is always told, even when it came on the last item.
    error: unchecked.length === 0 && progress.stop !== 'report_filed' ? null : appPartialSummary(progress.stop, unchecked.length),
    finishedAt: new Date().toISOString(),
  })
}
