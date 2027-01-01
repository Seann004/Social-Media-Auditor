import { supabase } from '../../config/supabase.js'
import { filledAnswersOf, isFilledByAi } from '../../services/filledAnswers.js'
import { fetchAllRows } from '../../services/paging.js'
import { WORK_ERRORS, type ListedItem, type WorkRepository } from './repository.js'
import type { Assignment } from './types.js'

const OFF_MARK = '__deactivated__'
/** PostgREST and Postgres for a table or column that isn't there: a database without migration 022. */
const NOT_THERE: readonly unknown[] = ['PGRST205', 'PGRST204', '42P01', '42703']

/** What save_work raises, and what the person reads. */
const SAVE_ERRORS: Record<string, () => Error> = {
  WORK_LOCKED: WORK_ERRORS.locked,
  WORK_CHANGED: WORK_ERRORS.changed,
  WORK_UNKNOWN_ITEM: WORK_ERRORS.unknownItem,
  WORK_UNKNOWN_AUDITOR: WORK_ERRORS.unknownAuditor,
  WORK_NOT_FOUND: WORK_ERRORS.notFound,
}

interface ItemRow {
  itemId: string
  checklistId: string
  category: string | null
  itemDescription: string
  itemCode: string | null
  reference: string | null
}

function throwOn(error: unknown): void {
  if (error) throw error
}

const toItem = (row: ItemRow, guidelineId: string): ListedItem => {
  const category = row.category ?? ''
  const on = !category.startsWith(OFF_MARK)
  return {
    itemId: row.itemId, guidelineId, category: on ? category : category.slice(OFF_MARK.length), on,
    code: row.itemCode ?? null, reference: row.reference ?? null, text: row.itemDescription,
  }
}

export const workRepository: WorkRepository = {
  async load(projectId) {
    const { data, error } = await supabase.from('Audit_Project').select('workDivided, workRevision, headAuditorId, submissionStatus').eq('projectId', projectId).maybeSingle()
    if (error && NOT_THERE.includes(error.code)) return null
    throwOn(error)
    const project = data as { workDivided?: boolean; workRevision?: number; headAuditorId: string | null; submissionStatus: string } | null
    if (typeof project?.workDivided !== 'boolean') return null
    const about = { revision: project.workRevision ?? 0, headAuditorId: project.headAuditorId, submissionStatus: project.submissionStatus }
    if (!project.workDivided) return { ...about, divided: false, assignments: [], submittedBy: [], submittedAt: {} }

    const [assignments, submissions] = await Promise.all([
      fetchAllRows<Assignment>((from, to) => supabase.from('Item_Assignment').select('itemId, userId').eq('projectId', projectId).order('itemId').order('userId').range(from, to)),
      fetchAllRows<{ userId: string; submittedAt: string }>((from, to) => supabase.from('Auditor_Submission').select('userId, submittedAt').eq('projectId', projectId).order('userId').range(from, to)),
    ])
    return {
      ...about, divided: true,
      assignments: assignments.map(({ itemId, userId }) => ({ itemId, userId })),
      submittedBy: submissions.map((s) => s.userId),
      submittedAt: Object.fromEntries(submissions.map((s) => [s.userId, s.submittedAt])),
    }
  },

  async items(projectId) {
    const { data, error } = await supabase.from('Checklist').select('checklistId, guidelineId').eq('projectId', projectId)
    throwOn(error)
    const guidelineOf = new Map((data as { checklistId: string; guidelineId: string }[] ?? []).map((c) => [c.checklistId, c.guidelineId]))
    if (guidelineOf.size === 0) return []
    const rows = await fetchAllRows<ItemRow>((from, to) =>
      supabase.from('Checklist_Item').select('itemId, checklistId, category, itemDescription, itemCode, reference').in('checklistId', [...guidelineOf.keys()]).order('itemId').range(from, to))
    return rows.map((row) => toItem(row, guidelineOf.get(row.checklistId)!))
  },

  async answers(projectId) {
    // The answers first: the AI marked an item before it answered it.
    const rows = await fetchAllRows<Assignment>((from, to) => supabase.from('Audit_Result').select('itemId, userId').eq('projectId', projectId).order('resultId').range(from, to))
    if (rows.length === 0) return []
    const filled = await filledAnswersOf(projectId)
    return rows.map(({ itemId, userId }) => ({ itemId, userId, filledByAi: isFilledByAi({ itemId, userId }, filled) }))
  },

  async settled(projectId) {
    const { data, error } = await supabase.from('Checklist_Resolution').select('itemId').eq('projectId', projectId)
    throwOn(error)
    return ((data ?? []) as { itemId: string }[]).map((r) => r.itemId)
  },

  async members(projectId) {
    const { data, error } = await supabase.from('Project_Member').select('userId').eq('projectId', projectId)
    throwOn(error)
    return ((data ?? []) as { userId: string }[]).map((m) => m.userId)
  },

  async save(projectId, by, revision, change, effects) {
    const { data, error } = await supabase.rpc('save_work', {
      p_project: projectId, p_by: by, p_revision: revision, p_assignments: change.assignments,
      p_off: change.off, p_on: change.on, p_reopen: effects.reopen, p_look_again: effects.lookAgain,
    })
    if (error) throw SAVE_ERRORS[error.message]?.() ?? error
    return data as number
  },

  async assign(projectId, itemId, userIds) {
    if (userIds.length === 0) return
    const { error } = await supabase.from('Item_Assignment').insert(userIds.map((userId) => ({ projectId, itemId, userId })))
    throwOn(error)
  },

  async dropAuditors(projectId, userIds) {
    for (const table of ['Item_Assignment', 'Auditor_Submission']) {
      const { error } = await supabase.from(table).delete().eq('projectId', projectId).in('userId', [...userIds])
      throwOn(error)
    }
  },

  async lookAgain(projectId, itemIds) {
    if (itemIds.length === 0) return
    const { error } = await supabase.from('Checklist_Resolution').update({ lookAgain: true }).eq('projectId', projectId).in('itemId', [...itemIds])
    throwOn(error)
  },

  async submitPart(projectId, userId) {
    const { error } = await supabase.from('Auditor_Submission').upsert({ projectId, userId, submittedAt: new Date().toISOString() }, { onConflict: 'projectId,userId', ignoreDuplicates: true })
    throwOn(error)
  },

  async reopenParts(projectId, userIds) {
    if (userIds.length === 0) return
    const { error } = await supabase.from('Auditor_Submission').delete().eq('projectId', projectId).in('userId', [...userIds])
    throwOn(error)
  },

  async raiseRevision(projectId, from) {
    const { error } = await supabase.from('Audit_Project').update({ workRevision: from + 1 }).eq('projectId', projectId).eq('workRevision', from)
    throwOn(error)
  },
}
