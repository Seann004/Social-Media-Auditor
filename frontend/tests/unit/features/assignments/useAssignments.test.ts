import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../src/features/assignments/api', () => ({ fetchWork: vi.fn(), previewWork: vi.fn(), saveWork: vi.fn() }))
import * as api from '../../../../src/features/assignments/api'
import { holds, setItem } from '../../../../src/features/assignments/sectionTicks'
import { useAssignments } from '../../../../src/features/assignments/useAssignments'
import { ALI, MEI, headWork } from './sample'

const fetchWork = vi.mocked(api.fetchWork)
const saveWork = vi.mocked(api.saveWork)
const PEOPLE = [ALI, MEI]
const failure = (message: string, status: number) => Object.assign(new Error(message), { status })

async function open() {
  const view = renderHook(() => useAssignments('p1', PEOPLE))
  await waitFor(() => expect(view.result.current.isLoading).toBe(false))
  return view.result
}

beforeEach(() => {
  vi.resetAllMocks()
  fetchWork.mockResolvedValue(headWork())
})

describe('useAssignments', () => {
  it('reads the work, and has nothing to save at first', async () => {
    const hook = await open()
    expect(hook.current.work).toEqual(headWork())
    expect(hook.current.isDirty).toBe(false)
  })

  it('takes an older server for one without the feature', async () => {
    fetchWork.mockRejectedValue(failure('Cannot GET', 404))
    const hook = await open()
    expect(hook.current.work).toEqual({ available: false })
    expect(hook.current.error).toBeNull()
  })

  it('says so when the work could not be read', async () => {
    fetchWork.mockRejectedValue(failure('The server broke.', 500))
    const hook = await open()
    expect(hook.current.work).toBeNull()
    expect(hook.current.error).toBe('The server broke.')
  })

  it('saves the ticks, and shows what the server then holds', async () => {
    const hook = await open()
    act(() => hook.current.change((d) => setItem(d, 'a1', MEI, true)))
    expect(hook.current.isDirty).toBe(true)
    const saved = headWork({ revision: 5, assignments: [...headWork().assignments, { itemId: 'a1', userId: MEI }] })
    saveWork.mockResolvedValue(saved)
    await act(async () => { expect(await hook.current.save()).toBe(true) })
    expect(saveWork.mock.calls[0][1]).toMatchObject({ revision: 4, off: [], on: [] })
    expect(saveWork.mock.calls[0][1].assignments).toContainEqual({ itemId: 'a1', userId: MEI })
    expect(hook.current.work).toEqual(saved)
    expect(hook.current.isDirty).toBe(false)
  })

  it('keeps the ticks when a save is refused, until the head auditor reloads', async () => {
    const hook = await open()
    act(() => hook.current.change((d) => setItem(d, 'a1', MEI, true)))
    saveWork.mockRejectedValue(failure('Someone changed the work meanwhile. Reload to see it.', 409))
    await act(async () => { expect(await hook.current.save()).toBe(false) })
    expect(hook.current.saveError).toBe('Someone changed the work meanwhile. Reload to see it.')
    expect(holds(hook.current.draft!, 'a1', MEI)).toBe(true)
    await act(async () => { await hook.current.reload() })
    expect(holds(hook.current.draft!, 'a1', MEI)).toBe(false)
    expect(hook.current.saveError).toBeNull()
  })

  it('keeps the own changes when the page reads the work again', async () => {
    const hook = await open()
    act(() => hook.current.change((d) => setItem(d, 'a1', MEI, true)))
    fetchWork.mockResolvedValue(headWork({ revision: 5 }))
    await act(async () => { await hook.current.refresh() })
    expect(holds(hook.current.draft!, 'a1', MEI)).toBe(true)
    expect(hook.current.isDirty).toBe(true)
  })

  it('shows why a preview failed', async () => {
    const hook = await open()
    vi.mocked(api.previewWork).mockRejectedValue(failure('This audit is locked.', 409))
    await act(async () => { expect(await hook.current.preview()).toBeNull() })
    expect(hook.current.saveError).toBe('This audit is locked.')
  })
})
