/** When the head auditor settles a question an auditor flagged, that auditor is told the final answer. */
import type { Notifier } from '../notifications/notifier.js'
import type { NotificationRepository } from '../notifications/repository.js'
import { flagAnsweredNotice } from './notices.js'

export interface FlagAnsweredDeps {
  /** The auditors whose answer on the question is "needs review". */
  flaggersOf: (projectId: string, itemId: string) => Promise<string[]>
  titleOf: (projectId: string) => Promise<string>
  people: Pick<NotificationRepository, 'listPeople'>
  notifier: Pick<Notifier, 'notify'>
  now?: () => Date
}

/** Tells them. Never throws: the final answer stands whatever happens here. */
export type TellFlaggers = (projectId: string, itemId: string, status: string, note: string) => Promise<void>

export function createFlagAnswered({ flaggersOf, titleOf, people, notifier, now = () => new Date() }: FlagAnsweredDeps): TellFlaggers {
  return async (projectId, itemId, status, note) => {
    try {
      const flaggers = await flaggersOf(projectId, itemId)
      if (flaggers.length === 0) return
      const [title, found] = await Promise.all([titleOf(projectId), people.listPeople(flaggers)])
      const resolvedAt = now().toISOString()
      for (const person of found) {
        await notifier.notify([person], flagAnsweredNotice({ projectId, itemId, userId: person.userId, title, status, note, resolvedAt }))
      }
    } catch (err) {
      console.error('[send-back] The auditor who flagged a question was not told its final answer:', { projectId, itemId, error: err instanceof Error ? err.message : 'unknown' })
    }
  }
}
