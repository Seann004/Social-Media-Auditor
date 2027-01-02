import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type SyncHandler = () => void
type StatusHandler = (status: string) => void

const { supabase, channels } = vi.hoisted(() => {
  const channels: Array<{
    name: string
    opts: unknown
    sync: SyncHandler | null
    status: StatusHandler | null
    state: Record<string, unknown[]>
    on: ReturnType<typeof vi.fn>
    subscribe: ReturnType<typeof vi.fn>
    track: ReturnType<typeof vi.fn>
    presenceState: () => Record<string, unknown[]>
  }> = []
  const supabase = {
    channel: vi.fn((name: string, opts: unknown) => {
      const ch = {
        name, opts, sync: null as SyncHandler | null, status: null as StatusHandler | null,
        state: {} as Record<string, unknown[]>,
        on: vi.fn(), subscribe: vi.fn(), track: vi.fn(async () => 'ok'),
        presenceState: () => ch.state,
      }
      ch.on.mockImplementation((_type: string, _filter: unknown, handler: SyncHandler) => { ch.sync = handler; return ch })
      ch.subscribe.mockImplementation((handler: StatusHandler) => { ch.status = handler; return ch })
      channels.push(ch)
      return ch
    }),
    removeChannel: vi.fn(),
  }
  return { supabase, channels }
})

vi.mock('../../../src/lib/supabase', () => ({ supabase }))

import { useStore } from '../../../src/store/useStore'
import { useTeamPresence } from '../../../src/hooks/useTeamPresence'

const online = () => useStore.getState().onlineUserIds

beforeEach(() => {
  channels.length = 0
  supabase.channel.mockClear()
  supabase.removeChannel.mockClear()
  useStore.setState({ currentUserId: '', onlineUserIds: [] } as never)
})
afterEach(() => vi.restoreAllMocks())

describe('useTeamPresence', () => {
  it('opens no channel when nobody is signed in', () => {
    renderHook(() => useTeamPresence())
    expect(supabase.channel).not.toHaveBeenCalled()
    expect(online()).toEqual([])
  })

  it('joins team-presence with the user id as key and announces the user once connected', () => {
    useStore.setState({ currentUserId: 'u1' } as never)
    renderHook(() => useTeamPresence())
    expect(supabase.channel).toHaveBeenCalledWith('team-presence', { config: { presence: { key: 'u1' } } })
    const ch = channels[0]
    expect(ch.track).not.toHaveBeenCalled()
    act(() => ch.status!('SUBSCRIBED'))
    expect(ch.track).toHaveBeenCalledWith({ userId: 'u1' })
  })

  it('holds the ids the connection reports, replacing them on each report', () => {
    useStore.setState({ currentUserId: 'u1' } as never)
    renderHook(() => useTeamPresence())
    const ch = channels[0]
    ch.state = { u1: [{}], u2: [{}] }
    act(() => ch.sync!())
    expect(online()).toEqual(['u1', 'u2'])
    ch.state = { u3: [{}] }
    act(() => ch.sync!())
    expect(online()).toEqual(['u3'])
  })

  it('counts one person with two tabs once', () => {
    useStore.setState({ currentUserId: 'u1' } as never)
    renderHook(() => useTeamPresence())
    const ch = channels[0]
    ch.state = { u1: [{ tab: 1 }, { tab: 2 }] }
    act(() => ch.sync!())
    expect(online()).toEqual(['u1'])
  })

  it.each(['CHANNEL_ERROR', 'TIMED_OUT'])('warns (not an error) and clears the list on %s', (status) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    useStore.setState({ currentUserId: 'u1' } as never)
    renderHook(() => useTeamPresence())
    const ch = channels[0]
    ch.state = { u1: [{}] }
    act(() => ch.sync!())
    expect(() => act(() => ch.status!(status))).not.toThrow()
    expect(log).toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    expect(online()).toEqual([])
  })

  it('removes the channel and clears the list when the page closes', () => {
    useStore.setState({ currentUserId: 'u1' } as never)
    const { unmount } = renderHook(() => useTeamPresence())
    const ch = channels[0]
    ch.state = { u1: [{}] }
    act(() => ch.sync!())
    unmount()
    expect(supabase.removeChannel).toHaveBeenCalledWith(ch)
    expect(online()).toEqual([])
  })

  it('removes the channel on sign-out and joins again for the next user', () => {
    useStore.setState({ currentUserId: 'u1' } as never)
    renderHook(() => useTeamPresence())
    act(() => useStore.setState({ currentUserId: '' } as never))
    expect(supabase.removeChannel).toHaveBeenCalledWith(channels[0])
    expect(channels).toHaveLength(1)
    act(() => useStore.setState({ currentUserId: 'u2' } as never))
    expect(supabase.channel).toHaveBeenLastCalledWith('team-presence', { config: { presence: { key: 'u2' } } })
    expect(channels).toHaveLength(2)
  })
})
