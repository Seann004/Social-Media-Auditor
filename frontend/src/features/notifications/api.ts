import { call } from '../guidelineTracking/api'
import type { NoticeList } from './types'

export const fetchNotifications = () => call<NoticeList>('/notifications')
export const markRead = (which: 'all' | readonly string[]) =>
  call<NoticeList>('/notifications/read', { method: 'POST', json: which === 'all' ? { all: true } : { ids: which } })
