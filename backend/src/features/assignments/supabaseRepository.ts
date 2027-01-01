import { supabase } from '../../config/supabase.js'
import { filledAnswersOf, isFilledByAi } from '../../services/filledAnswers.js'
import { fetchAllRows } from '../../services/paging.js'
import { WORK_ERRORS, type ListedItem, type StoredWork, type WorkRepository } from './repository.js'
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

interface ProjectRow {
  projectId: string
  workDivided?: boolean
  workRevision?: number
  headAuditorId: string | null
  submissionStatus: string
}

interface SubmissionRow {
  projectId: string
  userId: string
  submittedAt: string
}

/** Null for a row without the columns of migration 022. */
function toWork(row: ProjectRow, assignments: readonly Assignment[], submissions: readonly SubmissionRow[]): StoredWork | null {
  if (typeof row.workDivided !== 'boolean') return null
  return {
    projectId: row.projectId, divided: row.workDivided, revision: row.workRevision ?? 0, headAuditorId: row.headAuditorId, submissionStatus: row.submissionStatus,
    assignments: assignments.map(({ itemId, userId }) => ({ itemId, userId })),
    submittedBy: submissions.map((s) => s.userId),
    submittedAt: Object.fromEntries(submissions.map((s) => [s.userId, s.submittedAt])),
  }
}

function byProject<T extends { projectId: string }>(rows: readonly T[]): ReadonlyMap<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) groups.set(row.projectId, [...(groups.get(row.projectId) ?? []), row])
  return groups
}

export const workRepository: WorkRepository = {
  async load(projectId) {
    return (await workRepository.loadMany([projectId])).get(projectId) ?? null
  },

  async loadMany(projectIds) {
    if (projectIds.length === 0) return new Map()
    const { data, error } = await supabase.from('Audit_Project').select('projectId, workDivided, workRevision, headAuditorId, submissionStatus').in('projectId', [...projectIds])
    if (error && NOT_THERE.includes(error.code)) return new Map()
    throwOn(error)
    const projects = (data ?? []) as ProjectRow[]
    const divided = projects.filter((p) => p.workDivided === true).map((p) => p.projectId)
    const [assignments, submissions] = divided.length === 0 ? [[], []] : await Promise.all([
      fetchAllRows<Assignment & { projectId: string }>((from, to) => supabase.from('Item_Assignment').select('projectId, itemId, userId').in('projectId', divided).order('itemId').order('userId').range(from, to)),
      fetchAllRows<SubmissionRow>((from, to) => supabase.from('Auditor_Submission').select('projectId, userId, submittedAt').in('projectId', divided).order('projectId').order('userId').range(from, to)),
    ])
    const [assignmentsOf, submissionsOf] = [byProject(assignments), byProject(submissions)]
    return new Map(projects.flatMap((p) => {
      const work = toWork(p, assignmentsOf.get(p.projectId) ?? [], submissionsOf.get(p.projectId) ?? [])
      return work === null ? [] : [[p.projectId, work] as const]
    }))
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

  async toLookAt(projectId) {
    const { data, error } = await supabase.from('Checklist_Resolution').select('itemId').eq('projectId', projectId).eq('lookAgain', true)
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

  async switchItem({ itemId, category, on: isOn }, on) {
    if (isOn === on) return
    const { error } = await supabase.from('Checklist_Item').update({ category: on ? category : OFF_MARK + category }).eq('itemId', itemId)
    throwOn(error)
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

  async submissionStatus(projectId) {
    const { data, error } = await supabase.from('Audit_Project').select('submissionStatus').eq('projectId', projectId).single()
    throwOn(error)
    return (data as { submissionStatus: string }).submissionStatus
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

  async moveToReview({ projectId, revision, headAuditorId }) {
    const { data, error } = await supabase
      .from('Audit_Project')
      .update({ submissionStatus: 'pending_review', projectStatus: 'under_review', updatedAt: new Date().toISOString() })
      .eq('projectId', projectId).eq('workRevision', revision).in('submissionStatus', ['not_submitted', 'rejected'])
      .select('projectId')
    throwOn(error)
    if (!data || data.length === 0) return false
    const report = await supabase.from('Audit_Report').upsert({ projectId, userId: headAuditorId }, { onConflict: 'projectId', ignoreDuplicates: true })
    // The list of reports makes a missing one itself.
    if (report.error) console.error(`[assignments] Could not write the report of project ${projectId}:`, report.error)
    return true
  },

  async raiseRevision(projectId, from) {
    const { error } = await supabase.from('Audit_Project').update({ workRevision: from + 1 }).eq('projectId', projectId).eq('workRevision', from)
    throwOn(error)
  },
}
