import { useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { useStore } from '../store/useStore'

const CHANNEL = 'team-presence'

/**
 * While someone is signed in, announces them on a shared presence channel and keeps
 * the ids of everyone who has the app open in the store (onlineUserIds). Nothing is saved.
 */
export function useTeamPresence(): void {
  const userId = useStore((s) => s.currentUserId)
  const setOnlineUserIds = useStore((s) => s.setOnlineUserIds)

  useEffect(() => {
    if (!userId) {
      setOnlineUserIds([])
      return
    }
    const channel = supabase.channel(CHANNEL, { config: { presence: { key: userId } } })
    channel
      .on('presence', { event: 'sync' }, () => {
        setOnlineUserIds(Object.keys(channel.presenceState()))
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          channel.track({ userId }).catch((err: unknown) => console.error('Could not announce presence', err))
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.error(`Team presence connection failed: ${status}`)
          setOnlineUserIds([])
        }
      })

    return () => {
      supabase.removeChannel(channel)
      setOnlineUserIds([])
    }
  }, [userId, setOnlineUserIds])
}
