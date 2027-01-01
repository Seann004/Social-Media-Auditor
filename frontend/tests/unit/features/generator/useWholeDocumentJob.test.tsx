import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../src/features/generator/wholeDocumentApi'
import type { WholeDocumentResult } from '../../../../src/features/generator/wholeDocumentApi'
import { useWholeDocumentJob } from '../../../../src/features/generator/useWholeDocumentJob'

vi.mock('../../../../src/features/generator/wholeDocumentApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/features/generator/wholeDocumentApi')>()
  return { ...actual, startWholeDocument: vi.fn(), getWholeDocumentJob: vi.fn() }
})

const startWholeDocument = vi.mocked(api.startWholeDocument)
const getWholeDocumentJob = vi.mocked(api.getWholeDocumentJob)

const RESULT: WholeDocumentResult = {
  model: 'claude-sonnet-5-5',
  items: [],
  categories: [],
  quotesNotFound: 0,
  droppedItems: 0,
  inputTokens: 10,
  outputTokens: 5,
  costUsd: 0.0001,
  answeredBy: 'claude-sonnet-5-5',
  quality: {
    quotes: { found: 0, total: 0 },
    severalThings: [],
    repeats: [],
    splitLists: [],
    categories: { total: 0, oneItem: [] },
    severity: { critical: 0, major: 0, minor: 0 },
  },
}
const STARTED = '2026-12-21T10:00:00.000Z'
const running = { jobId: 'job-1', status: 'running' as const, startedAt: STARTED }
const done = { jobId: 'job-1', status: 'done' as const, startedAt: STARTED, finishedAt: STARTED, result: RESULT }

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  startWholeDocument.mockReset().mockResolvedValue({ jobId: 'job-1' })
  getWholeDocumentJob.mockReset().mockResolvedValue(running)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useWholeDocumentJob', () => {
  it('goes running then done with the result', async () => {
    getWholeDocumentJob.mockResolvedValueOnce(running).mockResolvedValueOnce(done)
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    expect(result.current.state.kind).toBe('idle')
    await act(async () => { await result.current.start('Article 5.') })
    expect(startWholeDocument).toHaveBeenCalledWith('Article 5.')
    expect(result.current.state.kind).toBe('running')
    await tick(3000)
    expect(result.current.state.kind).toBe('running')
    await tick(3000)
    expect(result.current.state).toEqual({ kind: 'done', result: RESULT })
  })

  it("takes the clock from the server's start time and keeps the run's progress", async () => {
    const progress = { step: 'reading' as const, stepStartedAt: '2026-12-21T10:00:05.000Z', partsDone: 1, partsTotal: 4, inParts: true }
    getWholeDocumentJob.mockResolvedValueOnce({ ...running, progress })
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    await tick(3000)
    expect(result.current.state).toEqual({ kind: 'running', startedAt: Date.parse(STARTED), progress })
  })

  it('updates the progress with each later answer', async () => {
    const at = (partsDone: number) => ({ step: 'reading' as const, stepStartedAt: '2026-12-21T10:00:05.000Z', partsDone, partsTotal: 4, inParts: true })
    getWholeDocumentJob.mockResolvedValueOnce({ ...running, progress: at(1) }).mockResolvedValueOnce({ ...running, progress: at(3) })
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    await tick(3000)
    await tick(3000)
    expect(result.current.state).toMatchObject({ kind: 'running', progress: at(3) })
  })

  it('goes failed with the reason message', async () => {
    getWholeDocumentJob.mockResolvedValue({ jobId: 'job-1', status: 'failed', startedAt: STARTED, finishedAt: STARTED, reason: 'cut_short', message: 'The reply was cut short.' })
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    await tick(3000)
    expect(result.current.state).toEqual({ kind: 'failed', message: 'The reply was cut short.', reason: 'cut_short' })
  })

  it('goes failed with the lost-run message on 404', async () => {
    getWholeDocumentJob.mockRejectedValue(new Error('This run is no longer on the server. It may have restarted. Start again.'))
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    await tick(3000)
    expect(result.current.state).toEqual({ kind: 'failed', message: 'This run is no longer on the server. It may have restarted. Start again.', reason: 'failed' })
  })

  it('goes failed when the start is refused', async () => {
    startWholeDocument.mockRejectedValue(new Error('Claude is not set up on the server.'))
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    expect(result.current.state).toEqual({ kind: 'failed', message: 'Claude is not set up on the server.', reason: 'failed' })
  })

  it('stops polling after unmount', async () => {
    const { result, unmount } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    await tick(3000)
    const calls = getWholeDocumentJob.mock.calls.length
    unmount()
    await tick(30_000)
    expect(getWholeDocumentJob.mock.calls.length).toBe(calls)
  })

  it('reset goes back to idle and stops polling', async () => {
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    act(() => result.current.reset())
    expect(result.current.state.kind).toBe('idle')
    await tick(30_000)
    expect(getWholeDocumentJob).not.toHaveBeenCalled()
    await settle()
  })

  it.each(['credit', 'rate', 'failed', 'declined', 'cut_short', 'unreadable'] as const)('passes a job failure reason through (%s)', async (reason) => {
    getWholeDocumentJob.mockResolvedValue({ jobId: 'job-1', status: 'failed', startedAt: STARTED, finishedAt: STARTED, reason, message: `Because ${reason}.` })
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    await tick(3000)
    expect(result.current.state).toEqual({ kind: 'failed', message: `Because ${reason}.`, reason })
  })

  it.each([400, 413])('calls a start the server refuses with %s rejected', async (status) => {
    startWholeDocument.mockRejectedValue(Object.assign(new Error('Too long.'), { status }))
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    expect(result.current.state).toEqual({ kind: 'failed', message: 'Too long.', reason: 'rejected' })
  })

  it('calls a start that cannot reach the server failed', async () => {
    startWholeDocument.mockRejectedValue(new TypeError('Failed to fetch'))
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    expect(result.current.state).toEqual({ kind: 'failed', message: 'Failed to fetch', reason: 'failed' })
  })

  it('calls a lost job (404 while asking) failed', async () => {
    getWholeDocumentJob.mockRejectedValue(Object.assign(new Error('Lost.'), { status: 404 }))
    const { result } = renderHook(() => useWholeDocumentJob(3000))
    await act(async () => { await result.current.start('Article 5.') })
    await tick(3000)
    expect(result.current.state).toEqual({ kind: 'failed', message: 'Lost.', reason: 'failed' })
  })
})
