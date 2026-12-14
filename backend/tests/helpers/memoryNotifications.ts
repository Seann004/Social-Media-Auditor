// In-memory stand-in for the notification table and the users.
import type { Notification, NotificationRepository, Person } from '../../src/features/notifications/repository.js'

export interface MemoryNotifications {
  repo: NotificationRepository
  rows: Map<string, Notification>
}

export function createMemoryNotifications(admins: Person[], heads: Person[] = []): MemoryNotifications {
  const rows = new Map<string, Notification>()
  const everyone = [...admins, ...heads]
  const own = (userId: string) => [...rows.values()].filter((n) => n.userId === userId)
  const repo: NotificationRepository = {
    listAdmins: async () => admins,
    listAffectedHeads: async () => heads,
    listPeople: async (ids) => everyone.filter((p) => ids.includes(p.userId)),
    insertNew: async (notices) => notices.forEach((n) => {
      if (!own(n.userId).some((o) => o.eventKey === n.eventKey)) rows.set(n.id, n)
    }),
    wasRemindedSince: async (guidelineId, since) => [...rows.values()].some((n) => n.guidelineId === guidelineId && n.kind !== 'new_version' && n.createdAt > since),
    listFor: async (userId, limit) => own(userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit),
    countUnread: async (userId) => own(userId).filter((n) => n.readAt === null).length,
    markRead: async (userId, ids, at) => own(userId).forEach((n) => {
      if (n.readAt === null && (ids === null || ids.includes(n.id))) rows.set(n.id, { ...n, readAt: at })
    }),
    listToEmail: async (after, takenBefore) => [...rows.values()].filter((n) =>
      n.createdAt > after && (n.emailStatus === 'pending' || (n.emailStatus === 'sending' && n.emailClaimedAt! < takenBefore))),
    claimEmail: async (n, at) => {
      const current = rows.get(n.id)
      if (!current || current.emailStatus !== n.emailStatus || current.emailTries !== n.emailTries) return false
      rows.set(n.id, { ...current, emailStatus: 'sending', emailTries: n.emailTries + 1, emailClaimedAt: at })
      return true
    },
    setEmailStatus: async (id, emailStatus) => {
      const current = rows.get(id)
      if (current) rows.set(id, { ...current, emailStatus })
    },
  }
  return { repo, rows }
}
