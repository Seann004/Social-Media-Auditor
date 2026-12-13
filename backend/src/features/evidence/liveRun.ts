/**
 * The live-run register: app runs that are going right now, in this server process, so that someone on the
 * project can watch the run's page and, at a bot check, clear it while the run waits. Runs execute inside the
 * process that answers the website (one copy runs), so the register can be plain memory.
 */
import type { Page } from 'playwright'

export interface LivePicture {
  jpeg: Buffer
  width: number
  height: number
}

/** What the live view needs of the session the AI is using. */
export interface LiveSessionHandle {
  page(): Page | null
  livePicture(): Promise<LivePicture | null>
}

export interface LiveWait {
  reason: string
  endsAt: number
  /** Someone opened the live view while this wait was open. */
  watched: boolean
  /** Someone sent a click, keys or a drag while this wait was open. */
  touched: boolean
}

export interface LiveRun {
  runId: string
  projectId: string
  session(): LiveSessionHandle | null
  wait: LiveWait | null
}

interface Entry extends LiveRun {
  allowProviders: (on: boolean) => void
  /** A wait ended with nobody watching: later checks in the run stop at once. */
  unwatchedWaitSeen: boolean
}

const runs = new Map<string, Entry>()

export function registerLiveRun(input: {
  runId: string
  projectId: string
  session: () => LiveSessionHandle | null
  allowProviders: (on: boolean) => void
}): void {
  runs.set(input.runId, { ...input, wait: null, unwatchedWaitSeen: false })
}

export function liveRunOf(runId: string): LiveRun | null {
  const entry = runs.get(runId)
  if (entry === undefined) return null
  return { runId: entry.runId, projectId: entry.projectId, session: entry.session, wait: entry.wait === null ? null : { ...entry.wait } }
}

/** Opens a wait: the run is idle at a check, and bot-check providers may load until it ends. */
export function startWait(runId: string, reason: string, maxMs: number, now: number = Date.now()): void {
  const entry = runs.get(runId)
  if (entry === undefined) return
  entry.wait = { reason, endsAt: now + maxMs, watched: false, touched: false }
  entry.allowProviders(true)
}

/**
 * Closes the wait. Returns who was there, or null when no wait was open. A wait that ran out with nobody watching
 * turns later waits of the run off; one that cleared by itself does not (such checks clear again without anyone).
 */
export function endWait(runId: string, outcome: { cleared: boolean } = { cleared: false }): { watched: boolean; touched: boolean } | null {
  const entry = runs.get(runId)
  if (entry === undefined || entry.wait === null) return null
  const { watched, touched } = entry.wait
  entry.wait = null
  entry.allowProviders(false)
  if (!watched && !outcome.cleared) entry.unwatchedWaitSeen = true
  return { watched, touched }
}

export function noteWatched(runId: string): void {
  const wait = runs.get(runId)?.wait
  if (wait) wait.watched = true
}

export function noteInput(runId: string): void {
  const wait = runs.get(runId)?.wait
  if (wait) {
    wait.watched = true
    wait.touched = true
  }
}

/** Whether a check may wait for a person. Always true for a run outside the register (the audit-Chrome scripts). */
export function mayWait(runId: string): boolean {
  return runs.get(runId)?.unwatchedWaitSeen !== true
}

export function liveState(runId: string, now: number = Date.now()): { waiting: { reason: string; secondsLeft: number } | null } {
  const wait = runs.get(runId)?.wait
  if (!wait) return { waiting: null }
  return { waiting: { reason: wait.reason, secondsLeft: Math.max(0, Math.floor((wait.endsAt - now) / 1000)) } }
}

export function removeLiveRun(runId: string): void {
  const entry = runs.get(runId)
  if (entry === undefined) return
  runs.delete(runId)
  entry.allowProviders(false)
}

/** Tests only: forget every run. */
export function resetLiveRuns(): void {
  runs.clear()
}
