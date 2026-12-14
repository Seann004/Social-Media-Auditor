import { randomUUID } from 'node:crypto'
import { canReceive, noticeEmail, type Mailer } from './email.js'
import type { Notification, NotificationRepository, Person } from './repository.js'

export type Notice = Pick<Notification, 'guidelineId' | 'kind' | 'title' | 'body' | 'link' | 'eventKey'>

export interface Notifier {
  /** Tells each person once: under the bell, and by email. */
  notify(people: readonly Person[], notice: Notice): Promise<void>
  /** Sends the emails that could not be sent before. */
  sendWaiting(): Promise<void>
}

export interface NotifierDeps {
  repo: NotificationRepository
  /** Null: notices only appear under the bell. */
  mailer: Mailer | null
  /** Where the app is, for the links in the emails. */
  appUrl: string
  now?: () => Date
}

const MAX_TRIES = 3
/** Older news is left out: it is still under the bell. */
const EMAIL_WITHIN_MS = 2 * 24 * 60 * 60 * 1000

/** A server that took an email this long ago has stopped halfway. Much longer than the mail service gets to answer. */
const TAKEN_MS = 15 * 60 * 1000

export function createNotifier({ repo, mailer, appUrl, now = () => new Date() }: NotifierDeps): Notifier {
  let sending: Promise<void> | null = null
  const ago = (ms: number): string => new Date(now().getTime() - ms).toISOString()

  async function sendOne(send: Mailer, notice: Notification, person: Person): Promise<void> {
    if (!(await repo.claimEmail(notice, now().toISOString()))) return
    try {
      await send(noticeEmail({ to: { name: person.userName, email: person.userEmail }, title: notice.title, body: notice.body, url: new URL(notice.link, appUrl).href }))
    } catch (err) {
      console.error('[notifications] An email was not sent:', err instanceof Error ? err.message : err)
      await repo.setEmailStatus(notice.id, notice.emailTries + 1 >= MAX_TRIES ? 'failed' : 'pending')
      return
    }
    await repo.setEmailStatus(notice.id, 'sent')
  }

  async function sendAll(): Promise<void> {
    if (!mailer) return
    const waiting = await repo.listToEmail(ago(EMAIL_WITHIN_MS), ago(TAKEN_MS))
    if (waiting.length === 0) return
    const people = new Map((await repo.listPeople([...new Set(waiting.map((n) => n.userId))])).map((p) => [p.userId, p]))
    for (const notice of waiting) {
      const person = people.get(notice.userId)
      if (person) await sendOne(mailer, notice, person)
    }
  }

  /** One round at a time. A caller that arrives during a round gets one of its own afterwards. */
  async function sendWaiting(): Promise<void> {
    while (sending) await sending
    sending = sendAll().finally(() => { sending = null })
    return sending
  }

  return {
    sendWaiting,
    async notify(people, notice) {
      const once = [...new Map(people.map((p) => [p.userId, p])).values()]
      if (once.length === 0) return
      const createdAt = now().toISOString()
      await repo.insertNew(once.map((person) => ({
        ...notice, id: randomUUID(), userId: person.userId, createdAt, readAt: null, emailTries: 0, emailClaimedAt: null,
        emailStatus: mailer && canReceive(person.userEmail) ? 'pending' : 'off',
      })))
      await sendWaiting()
    },
  }
}
