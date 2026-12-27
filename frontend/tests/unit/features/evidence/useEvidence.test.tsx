import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../../../src/store/useStore'
import * as api from '../../../../src/features/evidence/api'
import { EvidenceApiError } from '../../../../src/features/evidence/api'
import { makeAudit, makeDecision, makePage, makeRun, makeSuggestion } from '../../../../src/features/evidence/testFixtures'
import { useEvidence } from '../../../../src/features/evidence/useEvidence'
import type { LatestRunResponse, SuggestionsResponse } from '../../../../src/features/evidence/types'

vi.mock('../../../../src/features/evidence/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/features/evidence/api')>()
  return { ...actual, getLatestRun: vi.fn(), getSuggestions: vi.fn() }
})

const getLatestRun = vi.mocked(api.getLatestRun)
const getSuggestions = vi.mocked(api.getSuggestions)

const active = (status: 'queued' | 'capturing' | 'assessing' = 'capturing') =>
  makeRun({ id: 'run-2', status, finishedAt: null })
const latest = (run: ReturnType<typeof makeRun> | null): LatestRunResponse => ({ run, pages: run ? [makePage()] : [] })
const results = (): SuggestionsResponse => ({ run: null, suggestions: [], decisions: [] })
const sugg = (): SuggestionsResponse => ({
  run: makeRun(),
  suggestions: [makeSuggestion({ itemId: 'a' }), makeSuggestion({ id: 's-2', itemId: 'b' })],
  decisions: [makeDecision({ itemId: 'a' })],
})

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  useStore.setState({ authToken: null })
  getLatestRun.mockReset()
  getSuggestions.mockReset()
  getSuggestions.mockResolvedValue(sugg())
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useEvidence', () => {
  it('loads the latest run and the suggestions, keyed by item', async () => {
    getLatestRun.mockResolvedValue(latest(makeRun()))
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    expect(result.current.loading).toBe(true)
    await settle()
    expect(result.current.loading).toBe(false)
    expect(result.current.run?.id).toBe('run-1')
    expect([...result.current.suggestionsByItem.keys()]).toEqual(['a', 'b'])
    expect([...result.current.decisionsByItem.keys()]).toEqual(['a'])
    expect(result.current.resultRun?.id).toBe('run-1')
    expect(result.current.error).toBeNull()
  })

  it('sends nothing when disabled', async () => {
    const { result } = renderHook(() => useEvidence('p1', { enabled: false }))
    await tick(10_000)
    expect(getLatestRun).not.toHaveBeenCalled()
    expect(getSuggestions).not.toHaveBeenCalled()
    expect(result.current.loading).toBe(false)
  })

  it('polls every 3 seconds while the run is active, never overlapping', async () => {
    const slow = deferred<LatestRunResponse>()
    getLatestRun.mockResolvedValueOnce(latest(active())).mockReturnValueOnce(slow.promise)
    renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    expect(getLatestRun).toHaveBeenCalledTimes(1)
    await tick(3000)
    expect(getLatestRun).toHaveBeenCalledTimes(2)
    await tick(20_000) // the second poll has not answered: no third call
    expect(getLatestRun).toHaveBeenCalledTimes(2)
    getLatestRun.mockResolvedValue(latest(active('assessing')))
    await act(async () => { slow.resolve(latest(active('assessing'))) })
    await tick(2999)
    expect(getLatestRun).toHaveBeenCalledTimes(2)
    await tick(1)
    expect(getLatestRun).toHaveBeenCalledTimes(3)
  })

  it('asks once a minute while an audit waits for the next day, and again at once after a refresh', async () => {
    const waiting = makeAudit({ status: 'queued' }, { continuesAt: new Date(Date.now() + 12 * 3_600_000).toISOString() })
    getLatestRun.mockResolvedValue(latest(waiting))
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    await tick(59_000)
    expect(getLatestRun).toHaveBeenCalledTimes(1)
    await tick(1_000)
    expect(getLatestRun).toHaveBeenCalledTimes(2)
    getLatestRun.mockResolvedValue(latest(makeAudit()))
    await act(async () => { await result.current.refresh() })
    expect(getLatestRun).toHaveBeenCalledTimes(3)
    await tick(3_000)
    expect(getLatestRun).toHaveBeenCalledTimes(4)
  })

  it('loads the answers of an audit while it goes on, whenever there are more', async () => {
    getLatestRun.mockResolvedValue(latest(makeAudit({ categoriesDone: 1 })))
    renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    expect(getSuggestions).toHaveBeenCalledTimes(1)
    await tick(3_000)
    expect(getSuggestions).toHaveBeenCalledTimes(1)
    getLatestRun.mockResolvedValue(latest(makeAudit({ categoriesDone: 2 })))
    await tick(3_000)
    expect(getSuggestions).toHaveBeenCalledTimes(2)
    await tick(3_000)
    expect(getSuggestions).toHaveBeenCalledTimes(2)
  })

  it('refreshes suggestions once when the run finishes, then stops polling', async () => {
    getLatestRun.mockResolvedValueOnce(latest(active())).mockResolvedValue(latest(makeRun({ id: 'run-2' })))
    renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    expect(getSuggestions).toHaveBeenCalledTimes(1)
    await tick(3000)
    expect(getSuggestions).toHaveBeenCalledTimes(2)
    await tick(30_000)
    expect(getLatestRun).toHaveBeenCalledTimes(2)
    expect(getSuggestions).toHaveBeenCalledTimes(2)
  })

  it('treats a poll answering failed (stale sweep) as finished', async () => {
    getLatestRun
      .mockResolvedValueOnce(latest(active('queued')))
      .mockResolvedValue(latest(makeRun({ id: 'run-2', status: 'failed', error: 'Server restarted' })))
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    await tick(3000)
    expect(result.current.run?.status).toBe('failed')
    expect(getSuggestions).toHaveBeenCalledTimes(2)
    await tick(30_000)
    expect(getLatestRun).toHaveBeenCalledTimes(2)
  })

  it('stops polling on unmount and ignores an answer that arrives later', async () => {
    const slow = deferred<LatestRunResponse>()
    getLatestRun.mockResolvedValueOnce(latest(active())).mockReturnValueOnce(slow.promise)
    const { unmount } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    await tick(3000)
    unmount()
    await act(async () => { slow.resolve(latest(makeRun())) })
    await tick(30_000)
    expect(getLatestRun).toHaveBeenCalledTimes(2)
    expect(getSuggestions).toHaveBeenCalledTimes(1)
  })

  it('ignores a late answer for the previous project after projectId changes', async () => {
    const slowA = deferred<LatestRunResponse>()
    getLatestRun.mockReturnValueOnce(slowA.promise)
    getLatestRun.mockResolvedValueOnce(latest(makeRun({ id: 'run-B', projectId: 'pB' })))
    const { result, rerender } = renderHook(({ id }) => useEvidence(id, { enabled: true }), {
      initialProps: { id: 'pA' },
    })
    await settle()
    rerender({ id: 'pB' })
    await settle()
    expect(result.current.run?.id).toBe('run-B')
    await act(async () => { slowA.resolve(latest(makeRun({ id: 'run-A', projectId: 'pA' }))) })
    await settle()
    expect(result.current.run?.id).toBe('run-B')
    expect(getLatestRun.mock.calls.map((c) => c[0])).toEqual(['pA', 'pB'])
  })

  it('keeps polling through a 500 and shows an error only after several failures in a row', async () => {
    getLatestRun
      .mockResolvedValueOnce(latest(active()))
      .mockRejectedValue(new EvidenceApiError(500, 'Something went wrong on the server.'))
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    await tick(3000)
    expect(result.current.error).toBeNull()
    await tick(3000)
    expect(result.current.error).toBeNull()
    await tick(3000)
    expect(result.current.error?.status).toBe(500)
    expect(getLatestRun.mock.calls.length).toBeGreaterThanOrEqual(4)
    getLatestRun.mockResolvedValue(latest(active()))
    await tick(3000)
    expect(result.current.error).toBeNull()
  })

  it('stops polling on a 401 and reports it', async () => {
    getLatestRun
      .mockResolvedValueOnce(latest(active()))
      .mockRejectedValue(new EvidenceApiError(401, 'expired'))
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    await tick(3000)
    expect(result.current.error?.status).toBe(401)
    await tick(30_000)
    expect(getLatestRun).toHaveBeenCalledTimes(2)
  })

  it('loads again when the auth token arrives, ending the 401 a missing token caused', async () => {
    const noToken = new EvidenceApiError(401, 'You are not signed in.')
    getLatestRun.mockRejectedValue(noToken)
    getSuggestions.mockRejectedValue(noToken)
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    expect(result.current.error?.status).toBe(401)
    getLatestRun.mockResolvedValue(latest(makeRun()))
    getSuggestions.mockResolvedValue(sugg())

    act(() => useStore.setState({ authToken: 'tok' }))
    await settle()

    expect(result.current.error).toBeNull()
    expect(result.current.run?.id).toBe('run-1')
    expect([...result.current.suggestionsByItem.keys()]).toEqual(['a', 'b'])
  })

  it('keeps the older summary when the latest call fails', async () => {
    getLatestRun.mockResolvedValueOnce(latest(makeRun())).mockRejectedValue(new EvidenceApiError(500, 'x'))
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    await act(async () => { await result.current.refresh() })
    expect(result.current.error?.status).toBe(500)
    expect(result.current.suggestionsByItem.size).toBe(2)
    expect(result.current.resultRun?.id).toBe('run-1')
  })

  it('refresh calls made while one is in flight share one more load, not one each', async () => {
    getLatestRun.mockResolvedValueOnce(latest(makeRun()))
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    const slow = deferred<LatestRunResponse>()
    getLatestRun.mockReturnValueOnce(slow.promise).mockResolvedValue(latest(makeRun()))
    let all: Promise<unknown[]> = Promise.resolve([])
    act(() => { all = Promise.all([result.current.refresh(), result.current.refresh(), result.current.refresh()]) })
    await act(async () => { slow.resolve(latest(makeRun())); await all })
    expect(getLatestRun).toHaveBeenCalledTimes(3)
  })

  it('a refresh requested during another loads again, so the newest decision is not missed', async () => {
    const stale = results()
    const fresh: SuggestionsResponse = { run: makeRun(), suggestions: [makeSuggestion({ itemId: 'a' })], decisions: [makeDecision({ itemId: 'a' })] }
    getLatestRun.mockResolvedValue(latest(makeRun()))
    getSuggestions.mockResolvedValueOnce(results())
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    const slow = deferred<SuggestionsResponse>()
    getSuggestions.mockReturnValueOnce(slow.promise).mockResolvedValue(fresh)
    let all: Promise<unknown[]> = Promise.resolve([])
    act(() => { all = Promise.all([result.current.refresh(), result.current.refresh()]) })
    await act(async () => { slow.resolve(stale); await all })
    expect(result.current.decisionsByItem.has('a')).toBe(true)
  })

  it('rebuilds the maps instead of mutating them', async () => {
    getLatestRun.mockResolvedValue(latest(makeRun()))
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    const before = result.current.suggestionsByItem
    await act(async () => { await result.current.refresh() })
    expect(result.current.suggestionsByItem).not.toBe(before)
    expect(before.size).toBe(2)
  })
  it('keeps retrying the suggestions after a run finishes, showing an error after several failures', async () => {
    getLatestRun.mockResolvedValueOnce(latest(active())).mockResolvedValue(latest(makeRun({ id: 'run-2' })))
    getSuggestions
      .mockResolvedValueOnce(results())
      .mockRejectedValueOnce(new EvidenceApiError(500, 'x'))
      .mockRejectedValueOnce(new EvidenceApiError(500, 'x'))
      .mockRejectedValueOnce(new EvidenceApiError(500, 'x'))
      .mockResolvedValue(sugg())
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    await tick(3000)
    await tick(3000)
    expect(result.current.error).toBeNull()
    await tick(3000)
    expect(result.current.error?.status).toBe(500)
    expect(result.current.suggestionsByItem.size).toBe(0)
    await tick(3000)
    expect(result.current.error).toBeNull()
    expect(result.current.suggestionsByItem.size).toBe(2)
    const calls = getSuggestions.mock.calls.length
    await tick(30_000)
    expect(getSuggestions.mock.calls.length).toBe(calls)
  })

  it('does not poll while a refresh is in flight', async () => {
    getLatestRun.mockResolvedValueOnce(latest(active()))
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    const slow = deferred<LatestRunResponse>()
    getLatestRun.mockReturnValueOnce(slow.promise)
    let pending: Promise<void> = Promise.resolve()
    act(() => { pending = result.current.refresh() })
    await tick(10_000) // the poll timer fires meanwhile
    expect(getLatestRun).toHaveBeenCalledTimes(2)
    getLatestRun.mockResolvedValue(latest(active()))
    await act(async () => { slow.resolve(latest(active())); await pending })
  })

  it('waits for an in-flight poll before a refresh starts its own requests', async () => {
    const slow = deferred<LatestRunResponse>()
    getLatestRun.mockResolvedValueOnce(latest(active())).mockReturnValueOnce(slow.promise)
    const { result } = renderHook(() => useEvidence('p1', { enabled: true }))
    await settle()
    await tick(3000) // poll in flight
    let pending: Promise<void> = Promise.resolve()
    act(() => { pending = result.current.refresh() })
    await settle()
    expect(getLatestRun).toHaveBeenCalledTimes(2)
    getLatestRun.mockResolvedValue(latest(active()))
    await act(async () => { slow.resolve(latest(active())); await pending })
    expect(getLatestRun).toHaveBeenCalledTimes(3)
  })
})
