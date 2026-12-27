// Shapes of the notifications API (backend/src/features/notifications/routes.ts).

export interface Notice {
  id: string
  kind: 'new_version' | 'blocked' | 'check_failed' | 'possible_version' | 'account_reconnect' | 'audit_finished'
  title: string
  body: string
  /** The page of the app it leads to. */
  link: string
  readAt: string | null
  createdAt: string
}

export interface NoticeList {
  /** Newest first. */
  notifications: Notice[]
  unread: number
}
