import { randomUUID } from 'node:crypto'
import { supabase } from '../../config/supabase.js'
import { fetchAllRows } from '../../services/paging.js'
import type { ProjectGate, SendBackRepository } from './repository.js'
import type { SendBackRow } from './types.js'

const TABLE = 'Item_Send_Back'
const COLUMNS = 'id, projectId, itemId, userId, sentBy, note, sentAt, answeredAt, answerWhenSent'

function throwOn(error: unknown): void {
  if (!error) return
  throw error instanceof Error ? error : new Error((error as { message?: string }).message ?? 'The database did not answer.')
}

const toRow = (r: SendBackRow): SendBackRow => ({
  id: r.id, projectId: r.projectId, itemId: r.itemId, userId: r.userId, sentBy: r.sentBy, note: r.note, sentAt: r.sentAt, answeredAt: r.answeredAt ?? null, answerWhenSent: r.answerWhenSent ?? null,
})

export const sendBackRepository: SendBackRepository = {
  async answersNow(projectId, itemIds) {
    if (itemIds.length === 0) return []
    const { data, error } = await supabase.from('Audit_Result').select('itemId, userId, result').eq('projectId', projectId).in('itemId', [...itemIds])
    throwOn(error)
    return ((data ?? []) as { itemId: string; userId: string; result: string }[]).map(({ itemId, userId, result }) => ({ itemId, userId, result }))
  },

  async saveOpen(rows) {
    // Each send adds its notes; an earlier note on the same question stays until the auditor answers.
    const { error } = await supabase.from(TABLE).insert(rows.map((r) => ({ ...r, id: randomUUID() })))
    throwOn(error)
  },

  async list(projectId, userId) {
    const rows = await fetchAllRows<SendBackRow>((from, to) => {
      const query = supabase.from(TABLE).select(COLUMNS).eq('projectId', projectId)
      return (userId === undefined ? query : query.eq('userId', userId)).order('sentAt').range(from, to)
    }).catch((error: unknown) => { throwOn(error); return [] })
    return rows.map(toRow)
  },

  async markAnswered(projectId, userId, at) {
    const { error } = await supabase.from(TABLE).update({ answeredAt: at }).eq('projectId', projectId).eq('userId', userId).is('answeredAt', null)
    throwOn(error)
  },
}

export const projectGate: ProjectGate = {
  async info(projectId) {
    const { data, error } = await supabase.from('Audit_Project').select('projectTitle, headAuditorId, submissionStatus').eq('projectId', projectId).maybeSingle()
    throwOn(error)
    if (!data) return null
    const row = data as { projectTitle: string; headAuditorId: string | null; submissionStatus: string }
    return { title: row.projectTitle, headAuditorId: row.headAuditorId, submissionStatus: row.submissionStatus }
  },

  async reopen(projectId) {
    const { error } = await supabase
      .from('Audit_Project')
      .update({ submissionStatus: 'rejected', projectStatus: 'in_progress', updatedAt: new Date().toISOString() })
      .eq('projectId', projectId)
      .eq('submissionStatus', 'pending_review')
    throwOn(error)
  },
}
