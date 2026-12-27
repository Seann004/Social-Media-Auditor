/**
 * An audit of a whole checklist: every item is answered from the app's saved screens, and what these leave open is looked for in
 * the app. It works in turns and keeps its progress on the run, so it goes on after a restart or another run's turn.
 */
import { auditMemoryOf } from './appAuditItem.js'
import { accountsNow, isoIn, make, planOf, save, usableOf, withKinds, type AppHolder, type Progress, type Turn } from './appAuditMoves.js'
import { auditStateOf, isAppLeft, nextMove, withoutHalfStored, type AuditState } from './appAuditPlan.js'
import { checklistOf, dropCutShort, earlierAnswers, fillInAll, fromStore, saveState, StoreAway } from './appAuditStore.js'
import { endAudit } from './appAuditEnd.js'
import { auditTokenCap } from './appBudget.js'
import { whyNothingSaved } from './appCollect.js'
import { closeCheckSetup, configuredApp, openCheckSetup, putBackLeftOver, setupOf, SETUP_REMOVED, type CheckSetup, type OpenSetupInput } from './appRunSetup.js'
import type { AppChange } from './appTypes.js'
import { activeCollect } from './autoAuditStart.js'
import { AUDIT_MAX_SITTINGS, LOCKED_SUBMISSION_STATUSES, WAIT_FOR_SCREENS_MS } from './config.js'
import { planDuplicates, readDuplicateGroups } from './duplicateItems.js'
import { withPassageCache } from './passageCache.js'
import type { StopReason } from './runnerFinish.js'
import { createMeter, endIfRunGone, isSittingOver, logRunProblem, RunFailure, RunGoneError, type JobEnd, type RunCtx } from './runnerShared.js'

const NOTHING_TO_AUDIT = 'No screen of the app could be saved, so nothing was audited.'

type TurnEnd = 'again' | 'later' | { stop: StopReason | null; why: string | null }

const endWith = (stop: StopReason | null, why: string | null = null): TurnEnd => ({ stop, why })

/** Opens the app when it is needed, and anew when other accounts may be used than before or a person has signed one in again. */
function createAppHolder(ctx: RunCtx, input: OpenSetupInput): AppHolder {
  let current: { key: string; setup: CheckSetup } | null = null
  const close = async (): Promise<void> => {
    const last = current
    current = null
    if (last !== null) await closeCheckSetup(ctx, last.setup)
  }
  return {
    async openFor(accounts) {
      const key = JSON.stringify(accounts.map((a) => [a.id, a.connectionCheckedAt]))
      if (current?.key !== key) {
        await close()
        current = { key, setup: await openCheckSetup(ctx, input) }
      }
      return current.setup
    },
    close,
  }
}

async function turnOf({ deps, ...run }: RunCtx): Promise<Turn> {
  const ctx: RunCtx = { ...run, deps: { ...deps, repo: withPassageCache(deps.repo) } }
  const { appRepo } = configuredApp(ctx)
  const { picked } = await checklistOf(ctx)
  const platform = await fromStore(ctx, () => ctx.deps.audit.getPlatform(ctx.run.projectId))
  const plan = planDuplicates(picked, await readDuplicateGroups(ctx))
  const items = picked.filter((i) => !plan.twinIds.has(i.id))
  const meter = createMeter(ctx.run.tokensUsed)
  const cap = auditTokenCap()
  return { ctx, appRepo, platform, total: picked.length, items, plan, earlier: await earlierAnswers(ctx), meter, cap, app: createAppHolder(ctx, { platform, items, runCap: cap, meter }) }
}

/**
 * Puts back what a turn that was cut off left changed in the app, before anything else. Gives what stays changed. It counts as a
 * visit does while it lasts: an app that takes the server down when it is opened would do so again in every turn.
 */
async function putBackFirst(turn: Turn, state: AuditState): Promise<AppChange[]> {
  const { ctx, appRepo, app } = turn
  const readLeft = (): Promise<AppChange[]> => fromStore(ctx, () => appRepo.listChanges(ctx.run.id, { unrestoredOnly: true }))
  const left = await readLeft()
  if (left.length === 0 || isAppLeft(state)) return left
  const usable = usableOf(turn, await accountsNow(turn, state))
  try {
    await putBackLeftOver(ctx, left, usable, async () => {
      await saveState(ctx, { ...state, cutOff: state.cutOff + 1 })
      return app.openFor(usable)
    })
  } catch (err) {
    await endIfRunGone(ctx)
    logRunProblem(ctx, 'Could not open the app to put its settings back', err)
  }
  return readLeft()
}

/** Why there is no screen to audit from, as the last saving of them says. */
async function whyNoScreens(ctx: RunCtx): Promise<string> {
  const [last] = await fromStore(ctx, () => ctx.deps.repo.listCollectRuns(ctx.run.projectId, 1))
  return `${NOTHING_TO_AUDIT} ${whyNothingSaved(last)}`.trim()
}

/** Where the audit stands at the start of a turn, from what is stored alone. */
async function progressOf(turn: Turn, state: AuditState, leftChanged: AppChange[]): Promise<Progress> {
  const { ctx, appRepo } = turn
  const app = await fromStore(ctx, () => setupOf(ctx, appRepo))
  if (app === null) throw new RunFailure(SETUP_REMOVED)
  const answers = await fromStore(ctx, () => dropCutShort(ctx))
  const memory = await fromStore(ctx, () => auditMemoryOf(ctx, appRepo, app, turn.platform))
  if (memory.screens.walks.length === 0 && answers.length === 0 && state.waiting.length === 0) throw new RunFailure(await whyNoScreens(ctx))
  const results = new Map(answers.map((s) => [s.itemId, s.suggestedResult]))
  const whole = withoutHalfStored(state, new Set(results.keys()))
  return save(turn, { state: await fillInAll(ctx, whole, answers), results, memory, judged: new Map(), kinds: null, accounts: [], isSigningIn: false, leftChanged }, { categoriesTotal: turn.total })
}

/** Whether somebody has ended the audit: with Stop, or by submitting the answers. */
async function endedBySomebody(ctx: RunCtx): Promise<StopReason | null> {
  if (ctx.stopRequested() || ctx.run.stopRequestedAt !== null) return 'stopped'
  let submission: string | null
  try {
    submission = await ctx.deps.audit.getSubmissionStatus(ctx.run.projectId)
  } catch (err) {
    logRunProblem(ctx, 'Could not read whether the answers are submitted, so the audit goes on', err)
    return null
  }
  if (submission === null) throw new RunGoneError()
  return LOCKED_SUBMISSION_STATUSES.includes(submission) ? 'submitted' : null
}

/** Ends the turn, not the audit, unless this was the last one it has. */
async function rest(turn: Turn, progress: Progress): Promise<TurnEnd> {
  if (progress.state.sittings >= AUDIT_MAX_SITTINGS) return endWith('timeout')
  await save(turn, progress, { status: 'queued', currentItemId: null })
  return 'again'
}

/** Makes one move after another until the audit is through, has to end or wait, or it is another run's turn. */
async function goThrough(turn: Turn, start: Progress, since: number): Promise<TurnEnd> {
  const { ctx } = turn
  let progress = start
  for (let isFirst = true; ; ) {
    const ended = await endedBySomebody(ctx)
    if (ended !== null) return endWith(ended)
    let move = nextMove(planOf(turn, progress))
    if (move.kind !== 'end' && (ctx.signal.aborted || (!isFirst && isSittingOver(ctx, since)))) return rest(turn, progress)
    if (move.kind !== 'end' && move.kind !== 'read') {
      // Every item was read. What comes next depends on where the open ones show, and on the accounts at this moment.
      if (progress.kinds === null) {
        progress = await withKinds(turn, progress)
        continue
      }
      progress = { ...progress, ...(await accountsNow(turn, progress.state)) }
      move = nextMove(planOf(turn, progress))
    }
    if (move.kind === 'end') return endWith(null)
    const step = await make(turn, progress, move)
    if (step === 'later') return step
    if (step.stop !== null && step.stop !== 'timeout') return endWith(step.stop)
    progress = step.progress
    isFirst = false
  }
}

async function takeTurn(ctx: RunCtx): Promise<TurnEnd> {
  const since = ctx.deps.now()
  const kept = auditStateOf(ctx.run)
  // Its end was cut off, which is finished as it was begun.
  if (kept.ending !== null) return endWith(null)
  if (kept.sittings >= AUDIT_MAX_SITTINGS) return endWith('timeout')
  const state = { ...kept, sittings: kept.sittings + 1 }
  await saveState(ctx, state, { status: 'assessing', startedAt: ctx.run.startedAt ?? new Date().toISOString(), model: ctx.deps.model })
  const turn = await turnOf(ctx)
  try {
    const leftChanged = await putBackFirst(turn, state)
    const saving = await fromStore(ctx, () => activeCollect({ repo: ctx.deps.repo, now: ctx.deps.now, server: ctx.run.server ?? '' }, ctx.run.projectId))
    if (saving !== null) {
      const ended = await endedBySomebody(ctx)
      if (ended !== null) return endWith(ended)
      // Which costs none of its turns.
      await saveState(ctx, kept, { status: 'queued', resumeAfter: isoIn(ctx, WAIT_FOR_SCREENS_MS) })
      return 'later'
    }
    return await goThrough(turn, await progressOf(turn, state, leftChanged), since)
  } finally {
    await turn.app.close()
  }
}

/** How the turn ends, also when something broke outside a single item: the audit ends then, with the answers it has. */
async function howTurnEnds(ctx: RunCtx): Promise<TurnEnd> {
  try {
    return await takeTurn(ctx)
  } catch (err) {
    if (err instanceof RunGoneError || err instanceof StoreAway) throw err
    if (err instanceof RunFailure) return endWith('error', err.message)
    await endIfRunGone(ctx)
    logRunProblem(ctx, 'An audit broke off', err)
    return endWith('error')
  }
}

/**
 * Audits the whole checklist, one turn's worth. When the database is away for longer than it is asked again, the run is left as
 * it is, and this server's keeper takes it up again.
 */
export async function executeAudit(ctx: RunCtx): Promise<JobEnd> {
  try {
    const end = await howTurnEnds(ctx)
    if (end === 'again' || end === 'later') return end
    await endAudit(ctx, end.stop, end.why)
    return 'over'
  } catch (err) {
    if (!(err instanceof StoreAway)) throw err
    logRunProblem(ctx, 'The audit is left for later', err.cause ?? err)
    return 'later'
  }
}
