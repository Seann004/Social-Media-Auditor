import type { SupabaseClient } from '@supabase/supabase-js'
import { dbSafe } from '../evidence/dbText.js'
import type { Notification, NotificationRepository, Person } from './repository.js'

const TABLE = 'Notification'
/** The rest has its turn in the next round. */
const EMAILS_AT_ONCE = 200
const PERSON = 'userId, userName, userEmail'

interface DbResult<T> {
  data: T | null
  error: { message: string } | null
}

function unwrap<T>(op: string, { data, error }: DbResult<T>): T | null {
  if (error) throw new Error(`${op}: ${error.message}`)
  return data
}

export function createSupabaseNotificationRepository(db: SupabaseClient): NotificationRepository {
  const listPeople = async (userIds: readonly string[]): Promise<Person[]> =>
    userIds.length === 0 ? [] : (unwrap<Person[]>('listPeople', await db.from('User').select(PERSON).in('userId', [...userIds])) ?? [])

  return {
    listPeople,
    async listAdmins() {
      return unwrap<Person[]>('listAdmins', await db.from('User').select(PERSON).eq('role', 'admin')) ?? []
    },
    async listAffectedHeads(guidelineId) {
      const copies = unwrap<{ projectId: string }[]>('listCopies', await db.from('Guideline').select('projectId').eq('originalGuidelineId', guidelineId).not('projectId', 'is', null)) ?? []
      if (copies.length === 0) return []
      const projects = unwrap<{ headAuditorId: string | null }[]>(
        'listProjects', await db.from('Audit_Project').select('headAuditorId').in('projectId', copies.map((c) => c.projectId)).neq('projectStatus', 'completed'),
      ) ?? []
      return listPeople([...new Set(projects.flatMap((p) => p.headAuditorId ?? []))])
    },
    async insertNew(notifications) {
      if (notifications.length === 0) return
      unwrap('insertNew', await db.from(TABLE).upsert(dbSafe([...notifications]), { onConflict: 'userId,eventKey', ignoreDuplicates: true }))
    },
    async wasRemindedSince(guidelineId, since) {
      const res = await db.from(TABLE).select('id').eq('guidelineId', guidelineId).in('kind', ['blocked', 'check_failed']).gt('createdAt', since).limit(1)
      return (unwrap<unknown[]>('wasRemindedSince', res) ?? []).length > 0
    },
    async listFor(userId, limit) {
      return unwrap<Notification[]>('listFor', await db.from(TABLE).select('*').eq('userId', userId).order('createdAt', { ascending: false }).limit(limit)) ?? []
    },
    async countUnread(userId) {
      const { count, error } = await db.from(TABLE).select('id', { count: 'exact', head: true }).eq('userId', userId).is('readAt', null)
      if (error) throw new Error(`countUnread: ${error.message}`)
      return count ?? 0
    },
    async markRead(userId, ids, at) {
      const update = db.from(TABLE).update({ readAt: at }).eq('userId', userId).is('readAt', null)
      unwrap('markRead', await (ids === null ? update : update.in('id', [...ids])))
    },
    async listToEmail(createdAfter, takenBefore) {
      const open = () => db.from(TABLE).select('*').gt('createdAt', createdAfter).order('createdAt').limit(EMAILS_AT_ONCE)
      const waiting = unwrap<Notification[]>('listToEmail', await open().eq('emailStatus', 'pending')) ?? []
      const cutOff = unwrap<Notification[]>('listToEmail', await open().eq('emailStatus', 'sending').lt('emailClaimedAt', takenBefore)) ?? []
      return [...cutOff, ...waiting]
    },
    async claimEmail({ id, emailStatus, emailTries }, at) {
      const res = await db.from(TABLE).update({ emailStatus: 'sending', emailTries: emailTries + 1, emailClaimedAt: at })
        .eq('id', id).eq('emailStatus', emailStatus).eq('emailTries', emailTries).select('id')
      return (unwrap<unknown[]>('claimEmail', res) ?? []).length > 0
    },
    async setEmailStatus(id, emailStatus) {
      unwrap('setEmailStatus', await db.from(TABLE).update({ emailStatus }).eq('id', id))
    },
  }
}
