import { onRpc, tables, type Row } from './fakeSupabase.js'
import { PG, P, coreWorld, id } from '../fixtures/coreWorld.js'

const MARK = '__deactivated__'

/** A third item of project P, in the same section as PI1. */
export const PI3 = id(45)

/** The core world after migration 022, with a second item in P's "Age" section. */
export function workWorld(): Record<string, Row[]> {
  const world = coreWorld()
  return {
    ...world,
    Audit_Project: world.Audit_Project.map((p) => ({ ...p, workDivided: false, workRevision: 0 })),
    Checklist_Item: [
      ...world.Checklist_Item,
      { itemId: PI3, checklistId: 'pcl', originalItemId: null, category: 'Age', itemDescription: 'Ages are checked again later', severity: 'major', reference: 'Clause 3' },
    ],
    Item_Assignment: [],
    Auditor_Submission: [],
  }
}

/** Divides project P: each auditor with the items they do. */
export function divide(assignments: Record<string, string[]>, submittedBy: string[] = [], projectId = P): void {
  const project = tables.Audit_Project.find((p) => p.projectId === projectId)!
  Object.assign(project, { workDivided: true, workRevision: 1 })
  tables.Item_Assignment = Object.entries(assignments).flatMap(([userId, itemIds]) => itemIds.map((itemId) => ({ projectId, itemId, userId, assignedAt: '2027-01-01T00:00:00Z' })))
  tables.Auditor_Submission = submittedBy.map((userId) => ({ projectId, userId, submittedAt: '2027-01-02T00:00:00Z' }))
}

const fails = (message: string) => ({ data: null, error: { code: 'P0001', message } })

/** What save_work of migration 022 does, on the fake tables. The real one was tried on a real Postgres. */
export function installSaveWork(): void {
  onRpc('save_work', (a) => {
    const project = tables.Audit_Project.find((p) => p.projectId === a.p_project)
    if (!project) return fails('WORK_NOT_FOUND')
    if (['pending_review', 'approved'].includes(project.submissionStatus)) return fails('WORK_LOCKED')
    if (project.workRevision !== a.p_revision) return fails('WORK_CHANGED')
    const lists = tables.Checklist.filter((c) => c.projectId === a.p_project).map((c) => c.checklistId)
    const own = new Set(tables.Checklist_Item.filter((i) => lists.includes(i.checklistId)).map((i) => i.itemId))
    const named = [...a.p_assignments.map((x: Row) => x.itemId), ...a.p_off, ...a.p_on]
    if (named.some((itemId) => !own.has(itemId))) return fails('WORK_UNKNOWN_ITEM')
    const members = tables.Project_Member.filter((m) => m.projectId === a.p_project).map((m) => m.userId)
    if (a.p_assignments.some((x: Row) => !members.includes(x.userId))) return fails('WORK_UNKNOWN_AUDITOR')

    tables.Item_Assignment = [
      ...tables.Item_Assignment.filter((t) => t.projectId !== a.p_project),
      ...a.p_assignments.map((x: Row) => ({ projectId: a.p_project, ...x, assignedBy: a.p_by })),
    ]
    tables.Checklist_Item = tables.Checklist_Item.map((i) => {
      if (a.p_off.includes(i.itemId) && !i.category.startsWith(MARK)) return { ...i, category: MARK + i.category }
      if (a.p_on.includes(i.itemId) && i.category.startsWith(MARK)) return { ...i, category: i.category.slice(MARK.length) }
      return i
    })
    tables.Auditor_Submission = tables.Auditor_Submission.filter((s) => s.projectId !== a.p_project || !a.p_reopen.includes(s.userId))
    tables.Checklist_Resolution = tables.Checklist_Resolution.map((r) => (r.projectId === a.p_project && a.p_look_again.includes(r.itemId) ? { ...r, lookAgain: true } : r))
    Object.assign(project, { workDivided: true, workRevision: project.workRevision + 1 })
    return { data: project.workRevision, error: null }
  })
}

export const categoryOf = (itemId: string): string => tables.Checklist_Item.find((i) => i.itemId === itemId)!.category
export const holdersOf = (itemId: string): string[] => tables.Item_Assignment.filter((a) => a.itemId === itemId).map((a) => a.userId as string).sort()
export const submitters = (): string[] => tables.Auditor_Submission.map((s) => s.userId as string).sort()
export const GUIDELINE = PG
