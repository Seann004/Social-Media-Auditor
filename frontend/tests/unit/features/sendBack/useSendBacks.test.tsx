import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../src/lib/db', () => ({ request: vi.fn() }))
import * as db from '../../../../src/lib/db'
import { useSendBacks } from '../../../../src/features/sendBack/useSendBacks'
import { sendQuestionsBack } from '../../../../src/features/sendBack/api'
import type { SendBackRow } from '../../../../src/features/sendBack/types'

const request = vi.mocked(db.request)
const row = (itemId: string, userId: string, note: string, answeredAt: string | null = null): SendBackRow => ({
  id: `${itemId}-${userId}`, projectId: 'p1', itemId, userId, sentBy: 'head', note, sentAt: '2027-01-02T10:00:00.000Z', answeredAt,
})

beforeEach(() => vi.resetAllMocks())

describe('the send-backs of a project', () => {
  it('loads them and groups them by question, and keeps the open ones apart', async () => {
    request.mockResolvedValue({ sendBacks: [row('a1', 'ali', 'first'), row('a1', 'mei', 'first'), row('b1', 'ali', 'old', '2027-01-03T00:00:00.000Z')] })
    const { result } = renderHook(() => useSendBacks('p1'))
    await waitFor(() => expect(result.current.rows).toHaveLength(3))
    expect(request).toHaveBeenCalledWith('/projects/p1/send-backs')
    expect(result.current.byItem.get('a1')?.map((r) => r.userId)).toEqual(['ali', 'mei'])
    expect(result.current.open.map((r) => r.itemId)).toEqual(['a1', 'a1'])
  })

  it('shows what went wrong when they could not be loaded', async () => {
    request.mockRejectedValue(new Error('Server down'))
    const { result } = renderHook(() => useSendBacks('p1'))
    await waitFor(() => expect(result.current.error).toBe('Server down'))
    expect(result.current.rows).toEqual([])
  })

  it('reads them again on reload, so new ones show after sending', async () => {
    request.mockResolvedValueOnce({ sendBacks: [] }).mockResolvedValueOnce({ sendBacks: [row('a1', 'ali', 'new')] })
    const { result } = renderHook(() => useSendBacks('p1'))
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1))
    await act(async () => { await result.current.reload() })
    expect(result.current.rows.map((r) => r.note)).toEqual(['new'])
  })
})

describe('sending questions back', () => {
  it('posts the questions with their notes', async () => {
    request.mockResolvedValue({ success: true, sentTo: ['ali'], count: 2 })
    await expect(sendQuestionsBack('p1', [{ itemId: 'a1', note: 'x' }, { itemId: 'b1', note: 'y' }])).resolves.toEqual({ sentTo: ['ali'], count: 2 })
    expect(request).toHaveBeenCalledWith('/projects/p1/send-back', { method: 'POST', body: JSON.stringify({ items: [{ itemId: 'a1', note: 'x' }, { itemId: 'b1', note: 'y' }] }) })
  })

  it('passes on the server’s message when it is refused', async () => {
    request.mockRejectedValue(new Error("Bea hasn't submitted their part yet, so they can still change it themselves."))
    await expect(sendQuestionsBack('p1', [{ itemId: 'a1', note: 'x' }])).rejects.toThrow(/Bea hasn't submitted/)
  })
})
