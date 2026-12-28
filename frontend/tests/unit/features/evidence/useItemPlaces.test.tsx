import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../../../src/features/evidence/api'
import { EvidenceApiError } from '../../../../src/features/evidence/api'
import { makeItemPlace } from '../../../../src/features/evidence/testFixtures'
import { useItemPlaces } from '../../../../src/features/evidence/useItemPlaces'

vi.mock('../../../../src/features/evidence/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/features/evidence/api')>()),
  getItemPlaces: vi.fn(),
}))
const getItemPlaces = vi.mocked(api.getItemPlaces)
const needsAdult = { places: { i1: makeItemPlace({ missing: ["an adult's account"] }) } }

const open = (enabled = true) => renderHook(({ mark }) => useItemPlaces('p1', { enabled, mark }), { initialProps: { mark: 'before' } })

beforeEach(() => {
  getItemPlaces.mockReset()
})

describe('useItemPlaces', () => {
  it('asks again when an account was connected, and frees the item', async () => {
    getItemPlaces.mockResolvedValue(needsAdult)
    const { result, rerender } = open()
    await waitFor(() => expect(result.current.get('i1')?.missing).toEqual(["an adult's account"]))
    getItemPlaces.mockResolvedValue({ places: { i1: makeItemPlace() } })
    rerender({ mark: 'after' })
    await waitFor(() => expect(result.current.get('i1')?.missing).toEqual([]))
    expect(getItemPlaces).toHaveBeenCalledTimes(2)
  })

  it('locks nothing after a failure', async () => {
    getItemPlaces.mockResolvedValue(needsAdult)
    const { result, rerender } = open()
    await waitFor(() => expect(result.current.size).toBe(1))
    getItemPlaces.mockRejectedValue(new EvidenceApiError(500, 'down'))
    rerender({ mark: 'after' })
    await waitFor(() => expect(result.current.size).toBe(0))
  })

  it.each([[null], [{}], [{ places: 'x' }], [{ places: { i1: null, i2: { group: 'app' }, i3: { group: 'app', lock: 3, missing: [] } } }]])('leaves out an answer of another shape: %j', async (reply) => {
    getItemPlaces.mockResolvedValue(reply as never)
    const { result } = open()
    await waitFor(() => expect(getItemPlaces).toHaveBeenCalled())
    expect(result.current.size).toBe(0)
  })

  it('asks nothing while it is not enabled', () => {
    open(false)
    expect(getItemPlaces).not.toHaveBeenCalled()
  })
})
