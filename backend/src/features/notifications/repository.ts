export type NoticeKind = 'new_version' | 'blocked' | 'check_failed' | 'possible_version' | 'account_reconnect' | 'audit_finished' | 'questions_sent_back' | 'flag_answered'
/** sending: a server has taken it. off: no email goes out, because emails are not set up or the address cannot receive any. */
export type EmailStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'off'

export interface Person {
  userId: string
  userName: string
  userEmail: string
}

export interface Notification {
  id: string
  userId: string
  guidelineId: string | null
  kind: NoticeKind
  title: string
  body: string
  /** The page of the app it leads to. */
  link: string
  /** What it is about, so that nobody is told twice. */
  eventKey: string
  emailStatus: EmailStatus
  emailTries: number
  /** When a server last took it, to send it. */
  emailClaimedAt: string | null
  readAt: string | null
  createdAt: string
}

export interface NotificationRepository {
  listAdmins(): Promise<Person[]>
  /** The head auditors of audits that use a library guideline and are not completed. */
  listAffectedHeads(guidelineId: string): Promise<Person[]>
  listPeople(userIds: readonly string[]): Promise<Person[]>
  /** Adds the ones whose person was not told about the event yet, and leaves out the rest. */
  insertNew(notifications: readonly Notification[]): Promise<void>
  /** Whether the admins were asked after that time to look at this guideline's website. */
  wasRemindedSince(guidelineId: string, since: string): Promise<boolean>
  /** Newest first. */
  listFor(userId: string, limit: number): Promise<Notification[]>
  countUnread(userId: string): Promise<number>
  /** Marks one person's notices as read: the given ones, or all of them. */
  markRead(userId: string, ids: readonly string[] | null, at: string): Promise<void>
  /** The ones that wait, and the ones that a server took before `takenBefore` and never finished. Oldest first. */
  listToEmail(createdAfter: string, takenBefore: string): Promise<Notification[]>
  /** Takes it and counts a try before the email is sent, so that two servers never send the same one. False when another took it. */
  claimEmail(notification: Notification, at: string): Promise<boolean>
  setEmailStatus(id: string, status: EmailStatus): Promise<void>
}
