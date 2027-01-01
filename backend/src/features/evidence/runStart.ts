import type { AppRepository } from './appRepository.js'
import { unfinishedAppItems } from './appRunPlan.js'
import type { RunSource } from './appTypes.js'
import type { AuditData } from './auditData.js'
import {
  APP_RUN_TIMEOUT_MS,
  AUDIT_TIMEOUT_MS,
  COLLECT_TIMEOUT_MS,
  LOCKED_SUBMISSION_STATUSES,
  maxRunsPerProjectPerDay,
  MAX_STALE_SWEEP,
  OTHER_SERVER_SILENT_MS,
  RUNS_WINDOW_MS,
  RUN_TIMEOUT_MS,
  STALE_QUEUED_RUN_MS,
  STALE_RUN_MARGIN_MS,
} from './config.js'
import { ownItemsToCheck } from './ownPart.js'
import type { RunQueue } from './queue.js'
import type { RepoRepository } from './repoRepository.js'
import { unfinishedRepoItems } from './repoRunPlan.js'
import type { EvidenceRepository } from './repository.js'
import { unfinishedCategories } from './runPlan.js'
import type { EvidenceRun, RunKind, RunScope } from './types.js'

export interface RunStartDeps {
  repo: EvidenceRepository
  audit: Pick<AuditData, 'getSubmissionStatus' | 'listChecklistItems' | 'getOwnPart'>
  queue: RunQueue
  acquire: (projectId: string) => (() => void) | null
  /** This server, by `serverName`: the runs it starts are its own. */
  server: string
  /** Ends an audit whose server is gone, with the answers it has. Without it, such an audit fails as any lost run. */
  endLostAudit?(run: EvidenceRun): Promise<void>
  /** For app runs and their re-assess. */
  appRepo?: AppRepository
  /** For the re-assess of repo runs. */
  repoRepo?: RepoRepository
  /** Whether the server's AI is Claude, which alone can read a whole app at once. False refuses every check of an app. */
  hasClaude?: boolean
  /** For tests. Defaults to the clock. */
  now?: () => number
}

export interface Refusal {
  ok: false
  status: 400 | 403 | 404 | 409 | 429
  error: string
}

export type StartOutcome = { ok: true; run: EvidenceRun } | Refusal

const STALE_ERROR = 'This run was lost: the server stopped hearing from it. Start a new run.'
const RUN_IN_PROGRESS = 'A run is already in progress for this project.'
/** The project's lock is held: by another start, or by a sign-in that is opened or checked. */
export const PROJECT_BUSY = 'Something else is starting on this project. Try again in a moment.'
const NOTHING_UNFINISHED = 'Nothing is unfinished.'
const NONE_OF_YOURS = 'None of your items were in that run.'
const NEVER_OPENED = 'The unchecked items were never opened in the app; start a new app run to check them.'
const APP_NOT_CONFIGURED = "Checking inside the app isn't configured on this server."
export const NEEDS_CLAUDE = 'App checks need Claude. Add a Claude key first.'
const NEVER_OPENED_IN_CODE = 'The unchecked items were never opened in the code; start a new code run to check them.'
const CODE_NOT_CONFIGURED = "Reading code repositories isn't configured on this server."

export const refuse = (status: Refusal['status'], error: string): Refusal => ({ ok: false, status, error })

/** How long a run may take: an app run has its own, longer limit, and so has one turn of an audit or of saving an app's screens. A repo run has a pages run's. */
export function runTimeoutMsOf(run: Pick<EvidenceRun, 'source'> & Partial<Pick<EvidenceRun, 'kind'>>): number {
  if (run.kind === 'collect') return COLLECT_TIMEOUT_MS
  if (run.kind === 'audit') return AUDIT_TIMEOUT_MS
  return run.source === 'app' ? APP_RUN_TIMEOUT_MS : RUN_TIMEOUT_MS
}

/** Whether a run was lost with its server, as seen from `server`. */
export function isStale(run: EvidenceRun, now: number, server: string): boolean {
  if (run.server === null) return isPastItsAge(run, now)
  // Its keeper takes it up again, or ends it, within a minute or two.
  if (run.server === server) return false
  // One that waits for later gives no sign of life until then.
  const heard = Math.max(Date.parse(run.lastSeenAt ?? run.createdAt), run.resumeAfter === null ? 0 : Date.parse(run.resumeAfter))
  return now - heard > OTHER_SERVER_SILENT_MS
}

/** For a run stored before servers said who they are: only its age tells. */
function isPastItsAge(run: EvidenceRun, now: number): boolean {
  // A queued run has not started; judge it by when it was made.
  const since = Date.parse(run.startedAt ?? run.createdAt)
  if (Number.isNaN(since)) return false
  const age = now - since
  if (run.status === 'queued') return age > STALE_QUEUED_RUN_MS
  return age > runTimeoutMsOf(run) + STALE_RUN_MARGIN_MS
}

/** What finding out whether a project has a run going needs. */
export type SweepDeps = Pick<RunStartDeps, 'repo' | 'now' | 'server' | 'endLostAudit'>

/**
 * The run that really is still going, if any. A run whose last update was lost would otherwise lock
 * the project for good, so one past its bound is ended here and no longer counts. One whose server
 * comes back at that very moment is left to it.
 */
export async function sweepStaleRuns(deps: SweepDeps, projectId: string): Promise<EvidenceRun | null> {
  const now = (deps.now ?? Date.now)()
  for (let i = 0; i < MAX_STALE_SWEEP; i += 1) {
    const active = await deps.repo.activeRun(projectId)
    if (!active) return null
    if (!isStale(active, now, deps.server)) return active
    if (active.kind === 'audit' && deps.endLostAudit) await deps.endLostAudit(active)
    else await deps.repo.claimRun(active.id, active.lastSeenAt, { status: 'failed', error: STALE_ERROR, finishedAt: new Date(now).toISOString() })
  }
  return null
}

export interface NewRunPlan {
  projectId: string
  userId: string
  scope: RunScope
}

export type Prepared =
  | { refusal: StartOutcome }
  | {
      refusal?: undefined
      capturedInRunId?: string
      source?: RunSource
      kind?: RunKind
      checkedItemIds?: string[]
      promptVersion?: string
      /** What comes before the run is made, once nothing refuses it any more. */
      beforeRun?: () => Promise<void>
    }

/** Why the project's answers can't change any more, or null. */
export async function submittedRefusal({ audit }: Pick<RunStartDeps, 'audit'>, projectId: string): Promise<Refusal | null> {
  const submission = await audit.getSubmissionStatus(projectId)
  if (submission === null) return refuse(404, 'The project no longer exists.')
  return LOCKED_SUBMISSION_STATUSES.includes(submission) ? refuse(409, 'The audit has been submitted, so its answers can no longer change.') : null
}

/** Why the project may start no more runs today, or null. */
export async function dailyLimitRefusal({ repo, now }: Pick<RunStartDeps, 'repo' | 'now'>, projectId: string): Promise<Refusal | null> {
  const since = new Date((now ?? Date.now)() - RUNS_WINDOW_MS).toISOString()
  const dailyLimit = maxRunsPerProjectPerDay()
  if ((await repo.countRunsSince(projectId, since)) < dailyLimit) return null
  return refuse(429, `This project has used its ${dailyLimit} runs for today. Try again tomorrow.`)
}

/** Says what the run does. `own`: the items the auditor may check, null for every item. */
export type Prepare = (own: string[] | null) => Promise<Prepared>

/** The checks shared by a new run and a re-assess, then the run itself, all under the project's lock. */
export async function createAndQueue(deps: RunStartDeps, plan: NewRunPlan, prepare: Prepare): Promise<StartOutcome> {
  const release = deps.acquire(plan.projectId)
  if (!release) return refuse(409, PROJECT_BUSY)
  try {
    return await createUnderLock(deps, plan, prepare)
  } finally {
    release()
  }
}

/** The same for a caller that holds the project's lock. */
export async function createUnderLock(deps: RunStartDeps, plan: NewRunPlan, prepare: Prepare): Promise<StartOutcome> {
  const submitted = await submittedRefusal(deps, plan.projectId)
  if (submitted !== null) return submitted
  const own = await ownItemsToCheck(deps.audit, plan.projectId, plan.userId)
  if (own.refusal !== null) return own.refusal
  const prepared = await prepare(own.itemIds)
  if (prepared.refusal) return prepared.refusal
  if (await sweepStaleRuns(deps, plan.projectId)) return refuse(409, RUN_IN_PROGRESS)
  const overLimit = await dailyLimitRefusal(deps, plan.projectId)
  if (overLimit !== null) return overLimit
  await prepared.beforeRun?.()
  const run = await deps.repo.createRun({
    projectId: plan.projectId,
    startedBy: plan.userId,
    scope: plan.scope,
    server: deps.server,
    ...(prepared.capturedInRunId ? { capturedInRunId: prepared.capturedInRunId } : {}),
    ...(prepared.source ? { source: prepared.source } : {}),
    ...(prepared.kind ? { kind: prepared.kind } : {}),
    ...(prepared.checkedItemIds ? { checkedItemIds: prepared.checkedItemIds } : {}),
    ...(prepared.promptVersion ? { promptVersion: prepared.promptVersion } : {}),
  })
  deps.queue.enqueue(run.id)
  return { ok: true, run }
}

/** A check of pages names its items only when it is not about all of them. */
const limitedTo = (own: string[] | null): { checkedItemIds?: string[] } => (own === null ? {} : { checkedItemIds: own })

/** A run that captures pages from the saved addresses, then assesses every category. */
export function startRun(deps: RunStartDeps, projectId: string, userId: string): Promise<StartOutcome> {
  return createAndQueue(deps, { projectId, userId, scope: 'all' }, async (own) => {
    const source = await deps.repo.getSource(projectId)
    if (source && source.startUrls.length > 0) return limitedTo(own)
    return { refusal: refuse(400, 'Save the website addresses to check before starting a run.') }
  })
}

/**
 * A refusal when a re-assess of the unfinished would do nothing, so that it costs none of the day's
 * runs. A run in progress may yet leave something unfinished, so that is what the auditor is told then.
 * When the earlier suggestions cannot be read this rejects, and no run is created.
 */
async function refusalIfNothingUnfinished(deps: RunStartDeps, projectId: string, capturedInRunId: string, own: string[] | null): Promise<StartOutcome | null> {
  if (await sweepStaleRuns(deps, projectId)) return refuse(409, RUN_IN_PROGRESS)
  const items = (await deps.audit.listChecklistItems(projectId)).filter((i) => own === null || own.includes(i.id))
  const planned = await unfinishedCategories(deps.repo, { projectId, capturedInRunId }, items, (err) => Promise.reject(err))
  return planned.length === 0 ? refuse(409, NOTHING_UNFINISHED) : null
}

/**
 * The same refusal for an app run: the unfinished are the checked items with steps and no suggestion
 * from the app. When none is left and some items were never opened, only a new app run can check them.
 */
async function refusalIfNoAppItemUnfinished(deps: RunStartDeps, from: EvidenceRun): Promise<StartOutcome | null> {
  if (await sweepStaleRuns(deps, from.projectId)) return refuse(409, RUN_IN_PROGRESS)
  if (!deps.appRepo) return refuse(409, APP_NOT_CONFIGURED)
  const capture = { projectId: from.projectId, capturedInRunId: from.capturedInRunId }
  const unfinished = await unfinishedAppItems(deps.repo, deps.appRepo, capture, from.checkedItemIds)
  if (unfinished.length > 0) return null
  return refuse(409, from.uncheckedItemIds.length > 0 ? NEVER_OPENED : NOTHING_UNFINISHED)
}

/**
 * The same refusal for a repo run: the unfinished are the checked items with stored pieces and no
 * suggestion from the code. When none is left and some items were never searched, only a new code
 * run can check them.
 */
async function refusalIfNoRepoItemUnfinished(deps: RunStartDeps, from: EvidenceRun): Promise<StartOutcome | null> {
  if (await sweepStaleRuns(deps, from.projectId)) return refuse(409, RUN_IN_PROGRESS)
  if (!deps.repoRepo) return refuse(409, CODE_NOT_CONFIGURED)
  const capture = { projectId: from.projectId, capturedInRunId: from.capturedInRunId }
  const unfinished = await unfinishedRepoItems(deps.repo, deps.repoRepo, capture, from.checkedItemIds)
  if (unfinished.length > 0) return null
  return refuse(409, from.uncheckedItemIds.length > 0 ? NEVER_OPENED_IN_CODE : NOTHING_UNFINISHED)
}

/**
 * A run that assesses again from the pages an earlier run captured. It has no pages of its own, so it
 * points at the pages of the run it was made from. Only the latest results can be re-assessed: an old
 * tab would otherwise show suggestions from pages that are no longer the current ones. A re-assess of
 * an app run judges the recorded steps again, so it keeps the app run's source and checked items; a
 * re-assess of a repo run does the same with the stored pieces of code.
 */
export function startReassess(
  deps: RunStartDeps,
  projectId: string,
  userId: string,
  runId: string,
  scope: RunScope,
): Promise<StartOutcome> {
  return createAndQueue(deps, { projectId, userId, scope }, async (own) => {
    const earlier = await deps.repo.getRun(runId)
    // Only the auditor's own items of it are judged again.
    const from = earlier && own !== null ? { ...earlier, checkedItemIds: earlier.checkedItemIds.filter((id) => own.includes(id)), uncheckedItemIds: earlier.uncheckedItemIds.filter((id) => own.includes(id)) } : earlier
    if (!from || from.projectId !== projectId) return { refusal: refuse(404, 'That run was not found.') }
    if (from.status !== 'completed' && from.status !== 'partial') {
      return { refusal: refuse(409, 'Only a finished run can be assessed again.') }
    }
    // It judges as it goes, and what it left is done by another audit.
    if (from.kind === 'audit') return { refusal: refuse(409, 'Use Audit the rest instead.') }
    const latest = await deps.repo.latestResultRun(projectId)
    if (!latest || latest.capturedInRunId !== from.capturedInRunId) {
      return { refusal: refuse(409, 'A newer run has replaced these results. Reload the page and assess again from the latest run.') }
    }
    if (from.source === 'app' && deps.hasClaude === false) return { refusal: refuse(409, NEEDS_CLAUDE) }
    if (from.source === 'app' || from.source === 'repo') {
      if (own !== null && from.checkedItemIds.length === 0) return { refusal: refuse(409, NONE_OF_YOURS) }
      const check = from.source === 'app' ? refusalIfNoAppItemUnfinished : refusalIfNoRepoItemUnfinished
      const refusal = scope === 'unfinished' ? await check(deps, from) : null
      if (refusal) return { refusal }
      // The new run judges with the same prompt, so it records the same prompt version.
      return { capturedInRunId: from.capturedInRunId, source: from.source, checkedItemIds: from.checkedItemIds, promptVersion: from.promptVersion }
    }
    if (scope === 'unfinished') {
      const refusal = await refusalIfNothingUnfinished(deps, projectId, from.capturedInRunId, own)
      if (refusal) return { refusal }
    }
    return { capturedInRunId: from.capturedInRunId, ...limitedTo(own) }
  })
}
