import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGeneratorJobs } from '../../../../src/features/generator/jobs.js'
import type { OnProgress, RunProgress } from '../../../../src/features/generator/progress.js'
import { WholeDocumentError, type WholeDocumentResult } from '../../../../src/features/generator/wholeDocument.js'

/** The in-memory job store, with a pretend Claude run the test settles and a pretend clock. */
const RESULT: WholeDocumentResult = {
  model: 'claude-sonnet-5-5',
  answeredBy: 'claude-sonnet-5-5',
  items: [],
  categories: [],
  quotesNotFound: 0,
  droppedItems: 0,
  inputTokens: 10,
  outputTokens: 5,
  costUsd: 0.0001,
  quality: {
    quotes: { found: 0, total: 0 },
    severalThings: [],
    repeats: [],
    splitLists: [],
    categories: { total: 0, oneItem: [] },
    severity: { critical: 0, major: 0, minor: 0 },
  },
  review: { status: 'reviewed', answeredBy: null, checked: 0, split: 0, splitInto: 0, severitiesChanged: 0, ignored: 0 },
}
const INPUT = { text: 'Article 5. Providers must verify the age of every user.', platform: 'Social media' }

interface Pending {
  resolve: (r: WholeDocumentResult) => void
  reject: (e: unknown) => void
  onProgress: OnProgress
}

function setup() {
  const pending: Pending[] = []
  const run = vi.fn(
    (_input: unknown, onProgress: OnProgress) =>
      new Promise<WholeDocumentResult>((resolve, reject) => {
        pending.push({ resolve, reject, onProgress })
      }),
  )
  let clock = new Date('2026-12-21T10:00:00Z')
  const jobs = createGeneratorJobs({ run, now: () => clock })
  return {
    jobs,
    run,
    pending,
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms)
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createGeneratorJobs', () => {
  it('starts a job and reports it running', () => {
    const { jobs } = setup()
    const { jobId, alreadyRunning } = jobs.start('admin-1', INPUT)
    expect(alreadyRunning).toBe(false)
    expect(jobs.get('admin-1', jobId)).toEqual({ jobId, status: 'running', startedAt: '2026-12-21T10:00:00.000Z' })
  })

  it('reports the result when the run ends', async () => {
    const { jobs, pending, advance } = setup()
    const { jobId } = jobs.start('admin-1', INPUT)
    advance(90_000)
    pending[0].resolve(RESULT)
    await settle()
    expect(jobs.get('admin-1', jobId)).toEqual({
      jobId,
      status: 'done',
      startedAt: '2026-12-21T10:00:00.000Z',
      finishedAt: '2026-12-21T10:01:30.000Z',
      result: RESULT,
    })
  })

  it('reports the reason and message when the run fails with a WholeDocumentError', async () => {
    const { jobs, pending } = setup()
    const { jobId } = jobs.start('admin-1', INPUT)
    pending[0].reject(new WholeDocumentError('cut_short'))
    await settle()
    const view = jobs.get('admin-1', jobId)
    expect(view).toMatchObject({ status: 'failed', reason: 'cut_short', message: new WholeDocumentError('cut_short').message })
  })

  it('turns an unexpected error into failed with a plain message', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { jobs, pending } = setup()
    const { jobId } = jobs.start('admin-1', INPUT)
    pending[0].reject(new TypeError('cannot read x of undefined'))
    await settle()
    const view = jobs.get('admin-1', jobId)
    expect(view).toMatchObject({ status: 'failed', reason: 'failed', message: new WholeDocumentError('failed').message })
    expect(log).toHaveBeenCalled()
  })

  it('returns the running job instead of starting a second one for the same admin', () => {
    const { jobs, run } = setup()
    const first = jobs.start('admin-1', INPUT)
    const second = jobs.start('admin-1', INPUT)
    expect(run).toHaveBeenCalledTimes(1)
    expect(second).toEqual({ jobId: first.jobId, alreadyRunning: true })
  })

  it('lets two admins run at the same time', () => {
    const { jobs, run } = setup()
    const a = jobs.start('admin-1', INPUT)
    const b = jobs.start('admin-2', INPUT)
    expect(run).toHaveBeenCalledTimes(2)
    expect(a.jobId).not.toBe(b.jobId)
    expect(b.alreadyRunning).toBe(false)
  })

  it("hides one admin's job from another", () => {
    const { jobs } = setup()
    const { jobId } = jobs.start('admin-1', INPUT)
    expect(jobs.get('admin-2', jobId)).toBeNull()
  })

  it('starts a new job once the last one has finished', async () => {
    const { jobs, run, pending } = setup()
    const first = jobs.start('admin-1', INPUT)
    pending[0].resolve(RESULT)
    await settle()
    const second = jobs.start('admin-1', INPUT)
    expect(run).toHaveBeenCalledTimes(2)
    expect(second.alreadyRunning).toBe(false)
    expect(second.jobId).not.toBe(first.jobId)
  })

  it('forgets a finished job after an hour', async () => {
    const { jobs, pending, advance } = setup()
    const { jobId } = jobs.start('admin-1', INPUT)
    pending[0].resolve(RESULT)
    await settle()
    advance(60 * 60_000)
    expect(jobs.get('admin-1', jobId)).not.toBeNull()
    advance(1)
    expect(jobs.get('admin-1', jobId)).toBeNull()
  })

  const reading = (partsDone: number): RunProgress => ({
    step: 'reading',
    stepStartedAt: '2026-12-21T10:00:05.000Z',
    partsDone,
    partsTotal: 4,
    inParts: true,
  })

  it('shows the latest progress on the running view', () => {
    const { jobs, pending } = setup()
    const { jobId } = jobs.start('admin-1', INPUT)
    pending[0].onProgress(reading(1))
    pending[0].onProgress(reading(2))
    expect(jobs.get('admin-1', jobId)).toEqual({ jobId, status: 'running', startedAt: '2026-12-21T10:00:00.000Z', progress: reading(2) })
  })

  it('has no progress on a finished or failed view', async () => {
    const { jobs, pending } = setup()
    const done = jobs.start('admin-1', INPUT).jobId
    pending[0].onProgress(reading(1))
    pending[0].resolve(RESULT)
    await settle()
    expect(jobs.get('admin-1', done)).not.toHaveProperty('progress')
    const failed = jobs.start('admin-1', INPUT).jobId
    pending[1].onProgress(reading(1))
    pending[1].reject(new WholeDocumentError('credit'))
    await settle()
    expect(jobs.get('admin-1', failed)).not.toHaveProperty('progress')
  })

  it('ignores a progress report that arrives after the job finished', async () => {
    const { jobs, pending } = setup()
    const { jobId } = jobs.start('admin-1', INPUT)
    pending[0].resolve(RESULT)
    await settle()
    const before = jobs.get('admin-1', jobId)
    pending[0].onProgress(reading(3))
    expect(jobs.get('admin-1', jobId)).toEqual(before)
  })

  it('ignores a progress report for a job already forgotten', async () => {
    const { jobs, pending, advance } = setup()
    const { jobId } = jobs.start('admin-1', INPUT)
    pending[0].resolve(RESULT)
    await settle()
    advance(60 * 60_000 + 1)
    expect(jobs.get('admin-1', jobId)).toBeNull()
    expect(() => pending[0].onProgress(reading(3))).not.toThrow()
    expect(jobs.get('admin-1', jobId)).toBeNull()
  })

  it('never forgets a running job', () => {
    const { jobs, advance } = setup()
    const { jobId } = jobs.start('admin-1', INPUT)
    advance(5 * 60 * 60_000)
    expect(jobs.get('admin-1', jobId)).toMatchObject({ status: 'running' })
  })
})
