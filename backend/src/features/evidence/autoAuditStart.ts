/**
 * Starting what a whole audit works from: a run that saves the app's screens. It starts by itself once an account is
 * connected, so nobody has to ask for it, and one at a time per project.
 */
import { LOCKED_SUBMISSION_STATUSES, MAX_STALE_SWEEP } from './config.js'
import { isStale, sweepStaleRuns, type RunStartDeps, type SweepDeps } from './runStart.js'
import type { EvidenceRun, RunStatus } from './types.js'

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
