import { hostname as hostnameOfComputer } from 'node:os'
import { BEAT_MS, KEEPER_LOOK_MS, SILENT_MS } from './config.js'
import type { RunQueue } from './queue.js'
import type { EvidenceRepository } from './repository.js'
import type { EvidenceRun } from './types.js'

const RESTARTED = 'The server restarted while this check was running. Start it again.'

/**
 * Who a run belongs to. On Railway it is the service, not the deployment or the container, so that a new
 * deploy takes over from the one before it. On a computer it is the computer, with the port when one is
 * set: two servers on one computer must not take up each other's runs.
 */
export function serverName(env: Record<string, string | undefined>, hostname: string = hostnameOfComputer()): string {
  const service = env.RAILWAY_SERVICE_ID?.trim()
  if (service) return `railway:${service}`
  const port = env.PORT?.trim()
  return port ? `local:${hostname}:${port}` : `local:${hostname}`
}

/** The runs last heard from before `silentSince` that don't wait for later, oldest first. One that was asked to stop waits for nothing. Times are compared as times: the database writes them its own way. */
export function silentAmong(runs: readonly EvidenceRun[], silentSince: string, now: string): EvidenceRun[] {
  const waits = (run: EvidenceRun): boolean => run.stopRequestedAt === null && run.resumeAfter !== null && Date.parse(run.resumeAfter) > Date.parse(now)
  return runs
    .filter((run) => Date.parse(run.lastSeenAt ?? run.createdAt) < Date.parse(silentSince) && !waits(run))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
}

export interface RunKeeper {
  /** Beats and looks from now on, first after their interval. Starting twice changes nothing. */
  start(): void
  stop(): void
  /** Shows that the runs in this server's hands are alive, and hears what happened to them elsewhere. Never throws. */
  beat(): Promise<void>
  /** Takes up this server's runs that nobody works on any more. Never throws. */
  look(): Promise<void>
}

export interface RunKeeperDeps {
  repo: Pick<EvidenceRepository, 'beatRuns' | 'listSilentRuns' | 'claimRun' | 'listSuggestions'>
  queue: Pick<RunQueue, 'enqueue' | 'known'>
  server: string
  /** Somebody asked for the run to stop, on whichever server. Called again at every beat until it has ended. */
  onStopRequested?(runId: string): void
  /** The run was ended elsewhere while this server works on it. */
  onLost(runId: string): void
  /** The rest is for tests. */
  now?: () => number
  beatMs?: number
  lookMs?: number
}

function logProblem(what: string, err: unknown): void {
  console.error(`[evidence] ${what}:`, err instanceof Error ? err.message : 'unknown error')
}

/** A run that is long, or that had not started, goes on where it was. A check that was under way cannot: its browser is gone. */
const goesOn = (run: EvidenceRun): boolean => run.kind !== 'check' || run.startedAt === null

/**
 * Keeps this server's runs alive while it works on them, and takes them up again after it was away.
 * Two copies of a server may look at the same moment, as during a deploy: `claimRun` gives a run to one.
 */
export function createRunKeeper(deps: RunKeeperDeps): RunKeeper {
  const now = deps.now ?? Date.now
  const iso = (ms: number): string => new Date(ms).toISOString()
  let timers: ReturnType<typeof setInterval>[] = []

  /** An app check with answers takes its turn once more, only to be ended with them (executeAppRun): they were paid for. */
  const hasAnswers = async (run: EvidenceRun): Promise<boolean> => run.source === 'app' && run.capturedInRunId === run.id && (await deps.repo.listSuggestions(run.id)).length > 0

  async function takeUp(run: EvidenceRun): Promise<void> {
    const at = iso(now())
    if (!goesOn(run) && !(await hasAnswers(run))) {
      await deps.repo.claimRun(run.id, run.lastSeenAt, { status: 'failed', error: RESTARTED, finishedAt: at })
      return
    }
    if (await deps.repo.claimRun(run.id, run.lastSeenAt, { status: 'queued', lastSeenAt: at, resumeAfter: null })) deps.queue.enqueue(run.id)
  }

  async function beat(): Promise<void> {
    const inHand = deps.queue.known()
    try {
      const alive = new Map((await deps.repo.beatRuns(deps.server, inHand, iso(now()))).map((run) => [run.id, run]))
      // One that finished by itself during the beat is in nobody's hands now, and was not lost.
      const stillInHand = new Set(deps.queue.known())
      for (const id of inHand) {
        const run = alive.get(id)
        if (run === undefined) {
          if (stillInHand.has(id)) deps.onLost(id)
        } else if (run.stopRequestedAt !== null) deps.onStopRequested?.(id)
      }
    } catch (err) {
      logProblem("Could not show that this server's runs are alive", err)
    }
  }

  async function look(): Promise<void> {
    let silent: EvidenceRun[]
    try {
      silent = await deps.repo.listSilentRuns(deps.server, iso(now() - SILENT_MS), iso(now()))
    } catch (err) {
      logProblem('Could not look for runs to take up again', err)
      return
    }
    const inHand = new Set(deps.queue.known())
    for (const run of silent) {
      if (inHand.has(run.id)) continue
      try {
        await takeUp(run)
      } catch (err) {
        logProblem(`Could not take up run ${run.id} again`, err)
      }
    }
  }

  return {
    beat,
    look,
    start() {
      if (timers.length > 0) return
      timers = [setInterval(() => void beat(), deps.beatMs ?? BEAT_MS), setInterval(() => void look(), deps.lookMs ?? KEEPER_LOOK_MS)]
      // Not a reason to keep a process alive that has nothing else to do.
      timers.forEach((timer) => timer.unref())
    },
    stop() {
      timers.forEach((timer) => clearInterval(timer))
      timers = []
    },
  }
}
