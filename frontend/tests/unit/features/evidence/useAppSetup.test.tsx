import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../../../src/store/useStore'
import * as api from '../../../../src/features/evidence/api'
import { EvidenceApiError } from '../../../../src/features/evidence/api'
import type { AppSetupResponse } from '../../../../src/features/evidence/types'
import { useAppSetup } from '../../../../src/features/evidence/useAppSetup'

vi.mock('../../../../src/features/evidence/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/features/evidence/api')>()
  return { ...actual, getAppSetup: vi.fn() }
})
const getAppSetup = vi.mocked(api.getAppSetup)

const setup = (n: number): AppSetupResponse => ({
  app: { appUrl: `https://app${n}.example`, loginDomains: [], updatedAt: '2026-11-04T09:00:00.000Z' },
  accounts: [],
  secretKeyConfigured: true,
})

beforeEach(() => {
  getAppSetup.mockReset()
  useStore.setState({ authToken: 'tok' })
})
afterEach(() => useStore.setState({ authToken: null }))

describe('useAppSetup', () => {
  it('loads, then reloads on demand', async () => {
    getAppSetup.mockResolvedValueOnce(setup(1)).mockResolvedValueOnce(setup(2))
    const { result } = renderHook(() => useAppSetup('p1', { enabled: true }))
    expect(result.current.loading).toBe(true)
    await act(async () => {})
    expect(result.current.loading).toBe(false)
    expect(result.current.setup?.app?.appUrl).toBe('https://app1.example')
    await act(async () => {
      await result.current.reload()
    })
    expect(result.current.setup?.app?.appUrl).toBe('https://app2.example')
    expect(getAppSetup).toHaveBeenCalledTimes(2)
  })

  it("asks again every 10 seconds while the app's screens are saved, also after a failure", async () => {
    vi.useFakeTimers()
    try {
      const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
      getAppSetup.mockResolvedValueOnce({ ...setup(1), saving: true }).mockRejectedValueOnce(new EvidenceApiError(500, 'nope')).mockResolvedValue({ ...setup(1), saving: false })
      const { result, unmount } = renderHook(() => useAppSetup('p1', { enabled: true }))
      await tick(0)
      await tick(9_999)
      expect(getAppSetup).toHaveBeenCalledTimes(1)
      await tick(1)
      expect(getAppSetup).toHaveBeenCalledTimes(2)
      await tick(10_000)
      expect(getAppSetup).toHaveBeenCalledTimes(3)
      expect(result.current.setup?.saving).toBe(false)
      await tick(60_000)
      expect(getAppSetup).toHaveBeenCalledTimes(3)
      getAppSetup.mockResolvedValue({ ...setup(1), saving: true })
      await act(async () => { await result.current.reload() })
      unmount()
      await tick(60_000)
      expect(getAppSetup).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('makes no request when disabled', async () => {
    const { result } = renderHook(() => useAppSetup('p1', { enabled: false }))
    await act(async () => {
      await result.current.reload()
    })
    expect(getAppSetup).not.toHaveBeenCalled()
    expect(result.current.loading).toBe(false)
    expect(result.current.setup).toBeNull()
  })

  it.each([401, 403, 503])('stops loading and surfaces a %i as the error', async (status) => {
    getAppSetup.mockRejectedValue(new EvidenceApiError(status, 'nope'))
    const { result } = renderHook(() => useAppSetup('p1', { enabled: true }))
    await act(async () => {})
    expect(result.current.loading).toBe(false)
    expect(result.current.error?.status).toBe(status)
    expect(result.current.setup).toBeNull()
    expect(getAppSetup).toHaveBeenCalledTimes(1)
  })

  it('wraps a network failure as a status 0 error', async () => {
    getAppSetup.mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => useAppSetup('p1', { enabled: true }))
    await act(async () => {})
    expect(result.current.error?.status).toBe(0)
  })
})
