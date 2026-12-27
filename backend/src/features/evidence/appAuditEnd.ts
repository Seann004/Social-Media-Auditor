/**
 * The end of an audit of a whole checklist, however it came: what couldn't be checked is listed with the reason, the answers of
 * earlier runs stay for the rest, and people are told. An end that the server's stop cut off is finished, not begun again.
 */
import { auditStateOf, isAppLeft, usableNow, withReconnected, type AuditState } from './appAuditPlan.js'
import { answerTwins, checklistOf, dropCutShort, earlierAnswers, fillInAll, fromStore, saveState, StoreAway } from './appAuditStore.js'
import { auditMaxUsd } from './appBudget.js'
import { NOBODY_CONNECTED } from './appCollect.js'
import { configuredApp, leftChangedOf, NEEDS_RECONNECTING, setupOf } from './appRunSetup.js'
import { unusableReason } from './appSignInWatch.js'
import type { AssessItem } from './assess.js'
import { planDuplicates, readDuplicateGroups } from './duplicateItems.js'
import { appPartialSummary, itemIdsOfLostCategories, WHY_ENDED } from './itemRun.js'
import type { RunPatch } from './repository.js'
import { asSentence } from './runnerAssess.js'
import { autoMatchAnswers, carryForward, type StopReason } from './runnerFinish.js'
import { categoryKey, endIfRunGone, logRunProblem, RunGoneError, updateRunReliably, type RunCtx } from './runnerShared.js'
import type { EvidenceRun, Suggestion } from './types.js'

const SERVER_STOPPED = 'The server stopped several times while the app was open.'

/** What the end says. It is kept on the run before anything else is written, so that an end that was cut off says the same. */
interface Ending {
  stop: StopReason | null
  /** The items that weren't checked, by id. */
  unchecked: readonly string[]
  /** More about why, as sentences. */
  reasons: readonly string[]
  answered: number
  filled: number
}

/** Why nobody could look for some of the items in the app, a sentence each. */
async function whyNobodyLooked(ctx: RunCtx, kept: AuditState): Promise<string[]> {
  if (isAppLeft(kept)) return [SERVER_STOPPED]
  const accounts = (await fromStore(ctx, () => setupOf(ctx, configuredApp(ctx).appRepo)))?.accounts ?? []
  const state = withReconnected(kept, accounts)
  const now = ctx.deps.now()
  const reasons = accounts.flatMap(({ id, label, connection }) => {
    if (connection === 'needs_reconnect') return [`${unusableReason(label, NEEDS_RECONNECTING)}.`]
    return usableNow({ accounts: [id], state, now }).length === 0 ? [state.setAside[id].why] : []
  })
  return reasons.length === 0 && state.connected.length === 0 ? [NOBODY_CONNECTED] : reasons
}

interface Begun {
  state: AuditState
  picked: AssessItem[]
  answers: readonly Suggestion[]
  stop: StopReason | null
  why: string | null
}

/** Settles from what is stored what the end says, and keeps that on the run. Gives it with all the answers of the audit. */
async function begin(ctx: RunCtx, { state, picked, answers, stop, why }: Begun): Promise<{ ending: Ending; answers: readonly Suggestion[] }> {
  const plan = planDuplicates(picked, await readDuplicateGroups(ctx))
  const earlier = await earlierAnswers(ctx)
  let own = answers
  for (const answer of answers) {
    // The server may have stopped between an item and those that are the same requirement.
    const copies = await answerTwins(ctx, plan, answer, earlier, (id) => own.some((s) => s.itemId === id))
    own = [...own, ...copies]
  }

  const isAnswered = (id: string): boolean => own.some((s) => s.itemId === id)
  // One that is the same requirement as a proven one has a copy of its answer.
  const copied = state.proven.flatMap((id) => (plan.twinsOf.get(id) ?? []).map((t) => t.id)).filter(isAnswered)
  const { proven, filled } = await fillInAll(ctx, { ...state, proven: [...new Set([...state.proven, ...copied])] }, own)
  const left = new Set(state.unchecked.flatMap((id) => [id, ...(plan.twinsOf.get(id) ?? []).map((t) => t.id)]))
  const unchecked = picked.map((i) => i.id).filter((id) => !isAnswered(id) || left.has(id))
  const isAnyNotLookedFor = stop === null && state.unchecked.some(isAnswered)
  const reasons = why !== null ? [why] : isAnyNotLookedFor ? await whyNobodyLooked(ctx, state) : []
  const answered = own.filter((s) => s.suggestedResult !== null).length
  await saveState(
    ctx,
    { ...state, proven, filled, answered, reasons, ending: stop ?? 'done' },
    { uncheckedItemIds: unchecked, categoriesTotal: picked.length, categoriesDone: picked.filter((i) => isAnswered(i.id)).length },
  )
  return { ending: { stop, unchecked, reasons, answered, filled }, answers: own }
}

/** Tells people, and only then ends the run: nobody is told twice, but a notice that was never sent would be lost. */
async function finish(ctx: RunCtx, run: EvidenceRun, total: number, { stop, answered, filled }: Pick<Ending, 'stop' | 'answered' | 'filled'>, patch: RunPatch): Promise<void> {
  await ctx.deps.app?.notices?.tellAuditFinished?.({ ...run, ...patch }, { answered, filled, total, stoppedBy: stop === 'stopped' ? run.stopRequestedBy : null })
  if (!(await updateRunReliably(ctx, { ...patch, currentItemId: null, finishedAt: new Date().toISOString() }))) throw new StoreAway(null)
}

async function writeEnd(ctx: RunCtx, stop: StopReason | null, why: string | null): Promise<void> {
  // As it is by now: with its progress, and with who stopped it.
  const run = await fromStore(ctx, () => ctx.deps.repo.getRun(ctx.run.id))
  if (run === null) throw new RunGoneError()
  const state = auditStateOf(run)
  const { items, picked } = await checklistOf(ctx)
  const answers = await fromStore(ctx, () => dropCutShort(ctx))
  const stillChanged = await fromStore(ctx, () => leftChangedOf(ctx, configuredApp(ctx).appRepo))
  if (state.ending === null && answers.length === 0 && why !== null) {
    return finish(ctx, run, picked.length, { stop, answered: 0, filled: 0 }, { status: 'failed', error: [why, ...stillChanged].join(' ') })
  }

  const kept: Ending = { stop: state.ending === 'done' ? null : state.ending, unchecked: run.uncheckedItemIds, reasons: state.reasons, answered: state.answered, filled: state.filled }
  const { ending, answers: own } = state.ending === null ? await begin(ctx, { state, picked, answers, stop, why }) : { ending: kept, answers }
  const ownIds = new Set(own.map((s) => s.itemId))
  const lost = itemIdsOfLostCategories(items, await carryForward(ctx, items, ownIds, { anyCapture: true }), ownIds)
  await autoMatchAnswers(ctx, own.filter((s) => s.originSuggestionId === null))

  const unchecked = items.filter((i) => ending.unchecked.includes(i.id) || lost.includes(i.id))
  const isIncomplete = unchecked.length > 0 || ending.stop === 'report_filed'
  const summary = isIncomplete ? [asSentence(appPartialSummary(ending.stop, unchecked.length, auditMaxUsd()))] : []
  const sentences = [...summary, ...ending.reasons, ...stillChanged]
  await finish(ctx, run, picked.length, ending, {
    status: sentences.length === 0 ? 'completed' : 'partial',
    error: sentences.length === 0 ? null : sentences.join(' '),
    uncheckedItemIds: unchecked.map((i) => i.id),
    unassessedCategories: [...new Set(unchecked.map(categoryKey))],
  })
}

/**
 * Ends the audit with the answers it has. `stop`: why it ended before it was through, and `why` more about it, as a sentence for
 * the auditor. An audit without a single answer that has such a `why` has failed. Rejects with StoreAway when the database is
 * away: the end is written later then.
 */
export async function endAudit(ctx: RunCtx, stop: StopReason | null, why: string | null = null): Promise<void> {
  try {
    await writeEnd(ctx, stop, why)
  } catch (err) {
    if (err instanceof RunGoneError || err instanceof StoreAway) throw err
    await endIfRunGone(ctx)
    logRunProblem(ctx, 'The end of an audit broke off', err)
    // The project mustn't stay locked by it.
    const isEnded = await updateRunReliably(ctx, { status: 'partial', error: asSentence(WHY_ENDED.error), currentItemId: null, finishedAt: new Date().toISOString() })
    if (!isEnded) throw new StoreAway(err)
  }
}
