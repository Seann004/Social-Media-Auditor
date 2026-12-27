import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/features/guidelineTracking/api')>()),
  fetchChecklistUpdate: vi.fn(),
}))

import * as trackingApi from '../../../../src/features/guidelineTracking/api'
import { useChecklistUpdate } from '../../../../src/features/guidelineTracking/useChecklistUpdate'
import { updateJob } from './sample'

const api = vi.mocked(trackingApi)
const tick = () => act(async () => void await vi.advanceTimersByTimeAsync(5_000))

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => vi.useRealTimers())

describe('useChecklistUpdate', () => {
  it('looks every five seconds while an update runs, and stops when it is over', async () => {
    api.fetchChecklistUpdate.mockResolvedValue({ update: updateJob() })
    const { result } = renderHook(() => useChecklistUpdate('G1'))
    await waitFor(() => expect(result.current.job?.status).toBe('running'))
    await tick()
    expect(api.fetchChecklistUpdate).toHaveBeenCalledTimes(2)
    api.fetchChecklistUpdate.mockResolvedValue({ update: updateJob({ status: 'review' }) })
    await tick()
    expect(result.current.job?.status).toBe('review')
    await tick()
    expect(api.fetchChecklistUpdate).toHaveBeenCalledTimes(3)
  })

  it('goes on looking when one look fails', async () => {
    api.fetchChecklistUpdate.mockResolvedValueOnce({ update: updateJob() }).mockRejectedValueOnce(new Error('away')).mockResolvedValue({ update: updateJob({ status: 'review' }) })
    const { result } = renderHook(() => useChecklistUpdate('G1'))
    await waitFor(() => expect(result.current.job?.status).toBe('running'))
    await tick()
    expect(result.current.job?.status).toBe('running')
    await tick()
    expect(result.current.job?.status).toBe('review')
  })

  it('does not look again when nothing runs, or after the page is left', async () => {
    api.fetchChecklistUpdate.mockResolvedValue({ update: null })
    const { result, unmount } = renderHook(() => useChecklistUpdate('G1'))
    await waitFor(() => expect(result.current.isLoaded).toBe(true))
    await tick()
    expect(api.fetchChecklistUpdate).toHaveBeenCalledTimes(1)
    act(() => result.current.setJob(updateJob()))
    unmount()
    await tick()
    expect(api.fetchChecklistUpdate).toHaveBeenCalledTimes(1)
  })
})
