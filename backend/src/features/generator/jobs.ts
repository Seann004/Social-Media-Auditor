/**
 * Background jobs for the generator's "Full document" mode, kept in memory only. One running job per admin:
 * starting again while it runs returns the same job, so no second paid request is made. Finished jobs stay
 * readable for an hour; a server restart forgets them all.
 */
import { randomUUID } from 'node:crypto'
import { JOB_KEEP_MS } from './config.js'
import type { OnProgress, RunProgress } from './progress.js'
import { WholeDocumentError, type FailureReason, type WholeDocumentResult } from './wholeDocument.js'

export interface JobInput {
  text: string
  /** Left out when none was given; the instructions then name no platform. */
  platform?: string
}

export type JobView =
  | { jobId: string; status: 'running'; startedAt: string; progress?: RunProgress }
  | { jobId: string; status: 'done'; startedAt: string; finishedAt: string; result: WholeDocumentResult }
  | { jobId: string; status: 'failed'; startedAt: string; finishedAt: string; reason: FailureReason; message: string }

interface JobRecord {
  userId: string
  view: JobView
  finishedAtMs: number | null
}

export interface GeneratorJobsDeps {
  run: (input: JobInput, onProgress: OnProgress) => Promise<WholeDocumentResult>
  now?: () => Date
  keepMs?: number
}

export interface GeneratorJobs {
  start(userId: string, input: JobInput): { jobId: string; alreadyRunning: boolean }
  get(userId: string, jobId: string): JobView | null
}

export function createGeneratorJobs(deps: GeneratorJobsDeps): GeneratorJobs {
  const now = deps.now ?? (() => new Date())
  const keepMs = deps.keepMs ?? JOB_KEEP_MS
  let jobs: ReadonlyMap<string, JobRecord> = new Map()

  const replace = (jobId: string, record: JobRecord): void => {
    jobs = new Map(jobs).set(jobId, record)
  }

  const forgetOld = (): void => {
    const cutoff = now().getTime() - keepMs
    const kept = [...jobs].filter(([, job]) => job.finishedAtMs === null || job.finishedAtMs >= cutoff)
    if (kept.length !== jobs.size) jobs = new Map(kept)
  }

  /** Keeps the latest step on a running job; a report after the job finished or was forgotten changes nothing. */
  const progress = (jobId: string, update: RunProgress): void => {
    const job = jobs.get(jobId)
    if (job === undefined || job.view.status !== 'running') return
    replace(jobId, { ...job, view: { ...job.view, progress: update } })
  }

  const finish = (jobId: string, outcome: { result: WholeDocumentResult } | { error: unknown }): void => {
    const job = jobs.get(jobId)
    if (job === undefined) return
    const at = now()
    const base = { jobId, startedAt: job.view.startedAt, finishedAt: at.toISOString() }
    let view: JobView
    if ('result' in outcome) {
      view = { ...base, status: 'done', result: outcome.result }
    } else {
      const known = outcome.error instanceof WholeDocumentError
      if (!known) console.error('[generator] whole-document run failed unexpectedly', outcome.error)
      const failure = known ? (outcome.error as WholeDocumentError) : new WholeDocumentError('failed')
      view = { ...base, status: 'failed', reason: failure.reason, message: failure.message }
    }
    replace(jobId, { ...job, view, finishedAtMs: at.getTime() })
  }

  return {
    start(userId, input) {
      forgetOld()
      const running = [...jobs.values()].find((job) => job.userId === userId && job.view.status === 'running')
      if (running !== undefined) return { jobId: running.view.jobId, alreadyRunning: true }
      const jobId = randomUUID()
      replace(jobId, { userId, view: { jobId, status: 'running', startedAt: now().toISOString() }, finishedAtMs: null })
      let runPromise: Promise<WholeDocumentResult>
      try {
        runPromise = deps.run(input, (update) => progress(jobId, update))
      } catch (error) {
        runPromise = Promise.reject(error)
      }
      runPromise.then(
        (result) => finish(jobId, { result }),
        (error: unknown) => finish(jobId, { error }),
      )
      return { jobId, alreadyRunning: false }
    },
    get(userId, jobId) {
      forgetOld()
      const job = jobs.get(jobId)
      return job === undefined || job.userId !== userId ? null : job.view
    },
  }
}
