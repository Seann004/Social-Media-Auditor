import type { Tracker } from './tracker.js'

export interface Scheduler {
  start(): void
  stop(): void
}

export const DEFAULT_TICK_MS = 10 * 60 * 1000
/** The first look comes soon after start-up, so that a server that was asleep catches up. */
const FIRST_TICK_MS = 30 * 1000

/** Looks for due checks every few minutes while the server runs. A slow round is never overlapped by the next. */
export function createScheduler(tracker: Pick<Tracker, 'runDue'>, tickMs = DEFAULT_TICK_MS): Scheduler {
  let timer: NodeJS.Timeout | null = null
  let stopped = true

  const plan = (ms: number) => {
    if (stopped) return
    timer = setTimeout(() => void tick(), ms)
    timer.unref()
  }
  const tick = async () => {
    try {
      const checked = await tracker.runDue()
      if (checked > 0) console.info(`[guideline-tracking] ${checked} scheduled check(s) done.`)
    } catch (err) {
      console.error('[guideline-tracking] The scheduled checks failed:', err instanceof Error ? err.message : err)
    }
    plan(tickMs)
  }
  return {
    start() {
      if (!stopped) return
      stopped = false
      plan(Math.min(FIRST_TICK_MS, tickMs))
    },
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
    },
  }
}
