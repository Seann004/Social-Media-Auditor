import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../src/features/evidence/api'
import { EvidenceApiError } from '../../../../src/features/evidence/api'
import { useLiveRun } from '../../../../src/features/evidence/useLiveRun'

vi.mock('../../../../src/features/evidence/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/features/evidence/api')>()
  return { ...actual, getLiveState: vi.fn(), getLivePicture: vi.fn(), sendLiveClick: vi.fn(), sendLiveKeys: vi.fn(), sendLiveDrag: vi.fn() }
})

const getLiveState = vi.mocked(api.getLiveState)
const getLivePicture = vi.mocked(api.getLivePicture)
const sendLiveClick = vi.mocked(api.sendLiveClick)

const WAITING = { waiting: { reason: 'The page asks to prove the visitor is human.', secondsLeft: 252 } }
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

let pictures = 0
let revoked: string[]

beforeEach(() => {
  vi.useFakeTimers()
  pictures = 0
  revoked = []
  getLiveState.mockReset().mockResolvedValue({ waiting: null })
  getLivePicture.mockReset().mockImplementation(async () => ({ url: `blob:picture-${++pictures}`, width: 1200, height: 600 }))
  sendLiveClick.mockReset().mockResolvedValue(undefined)
  // The test browser has no object URLs: a stand-in records what is released.
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn((url: string) => void revoked.push(url)) })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useLiveRun: asking the server', () => {
  it('asks for the picture about every second while watching', async () => {
    renderHook(() => useLiveRun('p1', 'run-1'))
    await settle()
    expect(getLivePicture).toHaveBeenCalledTimes(1)
    await tick(1000)
    expect(getLivePicture).toHaveBeenCalledTimes(2)
    await tick(1000)
    expect(getLivePicture).toHaveBeenCalledTimes(3)
    expect(getLivePicture).toHaveBeenCalledWith('p1', 'run-1')
  })

  it('asks for the picture every half second while the run waits at a check', async () => {
    getLiveState.mockResolvedValue(WAITING)
    const { result } = renderHook(() => useLiveRun('p1', 'run-1'))
    await settle()
    expect(result.current.state).toEqual(WAITING)
    const before = getLivePicture.mock.calls.length
    await tick(1000)
    expect(getLivePicture.mock.calls.length - before).toBeGreaterThanOrEqual(2)
  })

  it('asks for the state every 2 seconds', async () => {
    renderHook(() => useLiveRun('p1', 'run-1'))
    await settle()
    expect(getLiveState).toHaveBeenCalledTimes(1)
    await tick(2000)
    expect(getLiveState).toHaveBeenCalledTimes(2)
  })

  it('stops asking when the run ends', async () => {
    const { rerender } = renderHook(({ runId }) => useLiveRun('p1', runId), { initialProps: { runId: 'run-1' as string | null } })
    await settle()
    rerender({ runId: null })
    const pictureCalls = getLivePicture.mock.calls.length
    const stateCalls = getLiveState.mock.calls.length
    await tick(5000)
    expect(getLivePicture.mock.calls.length).toBe(pictureCalls)
    expect(getLiveState.mock.calls.length).toBe(stateCalls)
  })

  it('keeps asking while the run has not joined the live view yet, then shows it', async () => {
    // A run is set up for a few seconds before it joins the live view: the server answers "not found" until then.
    getLiveState.mockRejectedValueOnce(new EvidenceApiError(404, 'Not found')).mockRejectedValueOnce(new EvidenceApiError(404, 'Not found'))
    getLivePicture.mockRejectedValueOnce(new EvidenceApiError(404, 'Not found')).mockRejectedValueOnce(new EvidenceApiError(404, 'Not found'))
    const { result } = renderHook(() => useLiveRun('p1', 'run-1'))
    await settle()
    expect(result.current.state).toBeNull()
    expect(result.current.picture).toBeNull()
    expect(result.current.pictureProblem).toBe(false)
    await tick(6000)
    expect(result.current.state).toEqual({ waiting: null })
    expect(result.current.picture?.url).toMatch(/^blob:picture-/)
  })

  it('says so when the picture cannot be read, and keeps asking', async () => {
    getLivePicture.mockRejectedValueOnce(new EvidenceApiError(200, 'The server sent a reply that could not be read.'))
    const { result } = renderHook(() => useLiveRun('p1', 'run-1'))
    await settle()
    expect(result.current.picture).toBeNull()
    expect(result.current.pictureProblem).toBe(true)
    await tick(1000)
    expect(result.current.picture?.url).toBe('blob:picture-1')
    expect(result.current.pictureProblem).toBe(false)
  })

  it('releases old pictures from memory, and the last one when it goes', async () => {
    const { result, unmount } = renderHook(() => useLiveRun('p1', 'run-1'))
    await settle()
    expect(result.current.picture?.url).toBe('blob:picture-1')
    await tick(1000)
    expect(result.current.picture?.url).toBe('blob:picture-2')
    expect(revoked).toContain('blob:picture-1')
    unmount()
    expect(revoked).toContain('blob:picture-2')
  })
})

describe('useLiveRun: sending input', () => {
  it('is sending while an input is on its way, and not after', async () => {
    let finish!: () => void
    sendLiveClick.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    const { result } = renderHook(() => useLiveRun('p1', 'run-1'))
    await settle()
    act(() => void result.current.click(120, 60))
    expect(result.current.sending).toBe(true)
    // Inputs go through a queue, so they reach the server in the order they were made.
    await settle()
    expect(sendLiveClick).toHaveBeenCalledWith('p1', 'run-1', 120, 60)
    expect(result.current.sending).toBe(true)
    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(0) })
    expect(result.current.sending).toBe(false)
  })

  it('shows the server’s sentence when an input is refused', async () => {
    sendLiveClick.mockRejectedValue(new EvidenceApiError(409, 'The run is not waiting at a check.'))
    const { result } = renderHook(() => useLiveRun('p1', 'run-1'))
    await settle()
    await act(async () => { await result.current.click(1, 1) })
    expect(result.current.error).toBe('The run is not waiting at a check.')
  })
})
