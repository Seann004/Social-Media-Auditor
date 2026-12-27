/**
 * Starting and stopping an audit of a whole checklist, its price, and what it works from: a run that saves the app's screens. That
 * one starts by itself once an account is connected, so nobody has to ask for it, and one at a time per project.
 */
import { auditEstimate, auditMaxUsd, type AiProvider, type AuditEstimate } from './appBudget.js'
import { areFresh, savedScreensOf } from './appLibrary.js'
import { connectedProjectOf, lockSetup, rememberSharedSetup, setupProjectOf, type ProjectSetup, type SharedSetupDeps } from './appSharedSetup.js'
import type { AuditData } from './auditData.js'
import { APP_PROMPT_VERSION, LOCKED_SUBMISSION_STATUSES, MAX_STALE_SWEEP, SILENT_MS } from './config.js'
import { createUnderLock, dailyLimitRefusal, isStale, PROJECT_BUSY, refuse, submittedRefusal, sweepStaleRuns, type Prepared, type Refusal, type RunStartDeps, type StartOutcome, type SweepDeps } from './runStart.js'
import type { EvidenceRun, RunScope, RunStatus } from './types.js'

const SAVING_LOST = "Saving the app's screens was cut off: its server stopped."
const GOING_ON: readonly RunStatus[] = ['queued', 'capturing', 'assessing']

/** The saving of the app's screens that is still going on, if any. One that was lost with its server is ended here and no longer counts. */
export async function activeCollect(deps: Pick<RunStartDeps, 'repo' | 'now' | 'server'>, projectId: string): Promise<EvidenceRun | null> {
  const now = (deps.now ?? Date.now)()
  for (const run of await deps.repo.listCollectRuns(projectId, MAX_STALE_SWEEP)) {
    if (!GOING_ON.includes(run.status)) continue
    if (!isStale(run, now, deps.server)) return run
    const isEnded = await deps.repo.claimRun(run.id, run.lastSeenAt, { status: 'failed', error: SAVING_LOST, finishedAt: new Date(now).toISOString() })
    // Its server came back at that very moment, and goes on with it.
    if (!isEnded) return run
  }
  return null
}

/** Everything that is still going on for the project: its check or audit, and the saving of the app's screens beside it. */
export async function activeRunsOf(deps: SweepDeps, projectId: string): Promise<EvidenceRun[]> {
  const runs = [await sweepStaleRuns(deps, projectId), await activeCollect(deps, projectId)]
  return runs.flatMap((run) => (run === null ? [] : [run]))
}

/** Starts saving the app's screens. Null when that is going on already, or when the audit's answers can no longer change. */
export async function startCollect(deps: RunStartDeps, projectId: string, userId: string | null): Promise<EvidenceRun | null> {
  // A lock of its own: a check that is starting, or an account that is checked, is no reason to leave it out.
  const release = deps.acquire(`${projectId}#collect`)
  if (release === null) return null
  try {
    const submission = await deps.audit.getSubmissionStatus(projectId)
    if (submission === null || LOCKED_SUBMISSION_STATUSES.includes(submission)) return null
    if ((await activeCollect(deps, projectId)) !== null) return null
    const run = await deps.repo.createRun({ projectId, startedBy: userId, scope: 'all', source: 'app', kind: 'collect', server: deps.server })
    deps.queue.enqueue(run.id)
    return run
  } finally {
    release()
  }
}

/** The same after an account was connected, which stays connected when this can't be started. Never throws. */
export async function collectAfterConnect(deps: RunStartDeps, projectId: string, userId: string): Promise<void> {
  try {
    await startCollect(deps, projectId, userId)
  } catch (err) {
    console.error(`Could not start saving the app's screens of project ${projectId}:`, err instanceof Error ? err.message : 'unknown error')
  }
}

export interface AutoAuditDeps extends Omit<RunStartDeps, 'audit' | 'appRepo'>, SharedSetupDeps {
  audit: RunStartDeps['audit'] & SharedSetupDeps['audit'] & Pick<AuditData, 'activateProject'>
  /** The AI that answers; null without one. */
  provider: AiProvider | null
  /** What one audit may cost, in US dollars. Defaults to the server's setting. */
  maxUsd?: number
  /** Stops an audit that this server is working on. False when it isn't. */
  stopRun(runId: string): boolean
  /** Ends an audit that nobody is working on, with the answers it has. */
  endAudit(run: EvidenceRun, stop: 'stopped' | 'lost'): Promise<void>
}

const CONNECT_FIRST = 'Connect a test account first.'
const NO_ITEMS = "This project's checklist has no items."
const NOTHING_LEFT = 'Nothing is left to audit.'

/** Why an audit of the project can't work from what is there, or null; and whether its screens are saved first. */
async function screensFor(deps: AutoAuditDeps, projectId: string, setup: ProjectSetup | null): Promise<{ refusal: Refusal } | { refusal: null; isSavingNeeded: boolean }> {
  if (setup === null) return { refusal: refuse(400, CONNECT_FIRST) }
  const connected = setup.accounts.filter((a) => a.connection === 'connected').map((a) => a.id)
  const saved = await savedScreensOf(deps, projectId, setup)
  if (connected.length === 0 && saved.walks.length === 0) return { refusal: refuse(400, CONNECT_FIRST) }
  return { refusal: null, isSavingNeeded: connected.length > 0 && !areFresh(saved, connected, (deps.now ?? Date.now)()) }
}

/** The items on the checklist now, and those of them that the last audit didn't check, both in its order. */
async function itemsOf({ audit, repo }: AutoAuditDeps, projectId: string): Promise<{ all: string[]; unfinished: string[] }> {
  const all = (await audit.listChecklistItems(projectId)).map((i) => i.id)
  const unchecked = new Set((await repo.latestAudit(projectId))?.uncheckedItemIds)
  return { all, unfinished: all.filter((id) => unchecked.has(id)) }
}

async function prepareAudit(deps: AutoAuditDeps, plan: { projectId: string; userId: string; scope: RunScope }, setup: ProjectSetup | null): Promise<Prepared> {
  const { projectId, userId, scope } = plan
  const screens = await screensFor(deps, projectId, setup)
  if (screens.refusal !== null) return screens
  const { all, unfinished } = await itemsOf(deps, projectId)
  if (all.length === 0) return { refusal: refuse(409, NO_ITEMS) }
  const checkedItemIds = scope === 'unfinished' ? unfinished : all
  if (checkedItemIds.length === 0) return { refusal: refuse(409, NOTHING_LEFT) }
  return {
    kind: 'audit',
    source: 'app',
    checkedItemIds,
    promptVersion: APP_PROMPT_VERSION,
    async beforeRun() {
      if (setup !== null) await rememberSharedSetup(deps, projectId, setup, userId)
      // Queued before the audit, which waits until they are saved.
      if (screens.isSavingNeeded) await startCollect(deps, projectId, userId)
    },
  }
}

/**
 * Starts an audit of the whole checklist, or of what the last one left. It opens no app by itself yet, so a sign-in window that
 * somebody has open is no reason to refuse it: the account is used once the window is closed.
 */
export async function startAudit(deps: AutoAuditDeps, projectId: string, userId: string, scope: RunScope): Promise<StartOutcome> {
  const locked = await lockSetup(deps, projectId)
  if (locked === null) return refuse(409, PROJECT_BUSY)
  let outcome: StartOutcome
  try {
    const plan = { projectId, userId, scope }
    outcome = await createUnderLock(deps, plan, () => prepareAudit(deps, plan, locked.setup))
  } finally {
    locked.release()
  }
  if (outcome.ok) {
    try {
      await deps.audit.activateProject(projectId)
    } catch (err) {
      // It is under way, whatever the project says.
      console.error(`[evidence] Could not move project ${projectId} to "in progress":`, err instanceof Error ? err.message : 'unknown error')
    }
  }
  return outcome
}

const ALREADY_ENDED = 'This audit has already ended.'

/** Whether no server is at work on the audit: it waits its turn or for a time, or its server has gone silent. */
function isNobodysWork(run: EvidenceRun, now: number): boolean {
  return run.status === 'queued' || now - Date.parse(run.lastSeenAt ?? run.createdAt) > SILENT_MS
}

/** Stops an audit as somebody asked: it ends with the answers it has. One that another server works on ends with that server's next sign of life. */
export async function stopAudit(deps: AutoAuditDeps, projectId: string, runId: string, userId: string): Promise<{ ok: true } | Refusal> {
  const found = await deps.repo.getRun(runId)
  if (found === null || found.projectId !== projectId || found.kind !== 'audit') return refuse(404, 'That audit was not found.')
  if (!GOING_ON.includes(found.status)) return refuse(409, ALREADY_ENDED)
  const now = (deps.now ?? Date.now)()
  // Kept first: whatever becomes of the servers, the audit doesn't go on.
  const run = await deps.repo.updateRun(runId, { stopRequestedAt: new Date(now).toISOString(), stopRequestedBy: userId })
  if (!deps.stopRun(runId) && isNobodysWork(run, now)) await deps.endAudit(run, 'stopped')
  return { ok: true }
}

/** What the website shows before an audit is started. */
export interface AuditOffer {
  ready: boolean
  /** Why it can't be started. */
  reason: string | null
  items: number
  /** Items that the last audit didn't check. */
  unfinished: number
  estimate: AuditEstimate | null
  /** The most it may cost. Null when the AI isn't paid for. */
  limitUsd: number | null
  /** The title of the project the app is connected from. Only for a project that doesn't exist yet. */
  from: string | null
}

function toOffer({ provider, maxUsd = auditMaxUsd() }: AutoAuditDeps, reason: string | null, items: { all: number; unfinished: number }, from: string | null): AuditOffer {
  const estimate = auditEstimate(items.all, provider, maxUsd)
  return { ready: reason === null, reason, items: items.all, unfinished: items.unfinished, estimate, limitUsd: estimate === null ? null : maxUsd, from }
}

/** What an audit of the project would cover and cost, and why it can't be started now, in the words of the refusal. `notSetUp`: what the server lacks. */
export async function offerAudit(deps: AutoAuditDeps, projectId: string, notSetUp: string | null): Promise<AuditOffer> {
  const { all, unfinished } = await itemsOf(deps, projectId)
  const reason = async (): Promise<string | null> => {
    if (notSetUp !== null) return notSetUp
    const submitted = await submittedRefusal(deps, projectId)
    if (submitted !== null) return submitted.error
    const screens = await screensFor(deps, projectId, await setupProjectOf(deps, projectId))
    if (screens.refusal !== null) return screens.refusal.error
    if (all.length === 0) return NO_ITEMS
    return (await dailyLimitRefusal(deps, projectId))?.error ?? null
  }
  return toOffer(deps, await reason(), { all: all.length, unfinished: unfinished.length }, null)
}

/** The same for a project this head auditor is about to create, on that platform and with that many items. */
export async function offerForNewProject(deps: AutoAuditDeps, headAuditorId: string, wanted: { platform: string; items: number }, notSetUp: string | null): Promise<AuditOffer> {
  const lender = await connectedProjectOf(deps, headAuditorId, wanted.platform)
  const reason = notSetUp ?? (lender === null ? CONNECT_FIRST : wanted.items === 0 ? NO_ITEMS : null)
  return toOffer(deps, reason, { all: wanted.items, unfinished: 0 }, lender?.title ?? null)
}
