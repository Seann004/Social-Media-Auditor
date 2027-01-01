/** Who does what in a project. Only its head auditor changes it; an auditor reads about their own part. */
import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import { requireProjectAccess, requireProjectOwner } from '../../middleware/projectAccess.js'
import { compareReferences, fetchAuditResults, fetchUserNames } from '../../services/dbService.js'
import { afterItemsSwitched } from './followUp.js'
import { planAssignmentChange } from './plan.js'
import { WORK_ERRORS, WorkError, type ListedItem, type StoredWork } from './repository.js'
import { auditorSummaries } from './auditorResults.js'
import { moveToReviewWhenReady, partsStateOf } from './submission.js'
import { workRepository as store } from './supabaseRepository.js'
import type { ChangeEffects, WorkChange } from './types.js'

/** More pairs than any project has: 187 items is the largest checklist so far. */
const MAX_ASSIGNMENTS = 20_000
const NOT_VALID = 'The list of who does what is missing or not valid.'

const itemIds = z.array(z.string().uuid()).max(MAX_ASSIGNMENTS)
const changeSchema = z.object({
  revision: z.number().int().min(0),
  assignments: z.array(z.object({ itemId: z.string().uuid(), userId: z.string().uuid() })).max(MAX_ASSIGNMENTS),
  off: itemIds,
  on: itemIds,
})

const switchSchema = z.object({ itemId: z.string().uuid(), on: z.boolean() })
const LOCKED_STATUSES: readonly string[] = ['pending_review', 'approved']

type Handler = (req: Request, res: Response) => Promise<unknown>

const handle = (run: Handler) => (req: Request, res: Response, _next: NextFunction): void => {
  run(req, res).catch((error: unknown) => {
    if (error instanceof WorkError) return res.status(error.status).json({ error: error.message })
    console.error('[assignments]', error)
    return res.status(500).json({ error: 'Something went wrong with the work of this project. Please try again.' })
  })
}

function readChange(body: unknown): { revision: number; change: WorkChange } {
  const parsed = changeSchema.safeParse(body)
  if (!parsed.success) throw new WorkError(NOT_VALID, 400)
  const { revision, assignments, off, on } = parsed.data
  const turnedOn = new Set(on)
  if (off.some((id) => turnedOn.has(id))) throw new WorkError("An item can't be switched on and off at once.", 400)
  const unique = new Map(assignments.map((a) => [`${a.itemId}|${a.userId}`, a]))
  return { revision, change: { assignments: [...unique.values()], off, on } }
}

const inOrder = (items: readonly ListedItem[]): ListedItem[] => [...items].sort((a, b) => compareReferences(a.reference, b.reference))

async function headView(projectId: string, work: StoredWork) {
  const { divided, revision, assignments, submittedBy, submissionStatus } = work
  return { available: true, divided, revision, items: inOrder(await store.items(projectId)), assignments, submittedBy, submissionStatus }
}

async function auditorView(projectId: string, work: StoredWork, userId: string) {
  const on = new Set((await store.items(projectId)).filter((i) => i.on).map((i) => i.itemId))
  const assigned = work.assignments.filter((a) => on.has(a.itemId))
  const mine = new Set(assigned.filter((a) => a.userId === userId).map((a) => a.itemId))
  const shared = new Set(assigned.filter((a) => a.userId !== userId && mine.has(a.itemId)).map((a) => a.itemId))
  return { available: true, divided: work.divided, myItemCount: work.divided ? mine.size : on.size, mySubmittedAt: work.submittedAt[userId] ?? null, sharedItemIds: [...shared], ...(work.divided ? await partsStateOf(work) : { waitingFor: [], unassigned: 0 }) }
}

/** Checks a change against the project as it is now, and works out what it would do. */
async function weigh(projectId: string, body: unknown): Promise<{ revision: number; change: WorkChange; effects: ChangeEffects }> {
  const { revision, change } = readChange(body)
  const work = await store.load(projectId)
  if (work === null) throw WORK_ERRORS.unavailable()
  if (work.revision !== revision) throw WORK_ERRORS.changed()
  const [items, answers, settled, members] = await Promise.all([store.items(projectId), store.answers(projectId), store.settled(projectId), store.members(projectId)])
  const known = new Set(items.map((i) => i.itemId))
  if ([...change.assignments.map((a) => a.itemId), ...change.off, ...change.on].some((id) => !known.has(id))) throw WORK_ERRORS.unknownItem()
  // The head auditor is a member of their own project, and does none of its items.
  const onProject = new Set(members.filter((userId) => userId !== work.headAuditorId))
  if (change.assignments.some((a) => !onProject.has(a.userId))) throw WORK_ERRORS.unknownAuditor()
  return { revision, change, effects: planAssignmentChange({ work, items, answers, settled }, change) }
}

export function createAssignmentsRouter(): Router {
  const router = Router()
  const headOnly = [requireAuth, requireRole('head_auditor'), requireProjectOwner('id')]

  router.get('/projects/:id/work', requireAuth, requireProjectAccess('id'), handle(async (req, res) => {
    const projectId = String(req.params.id)
    const { userId } = req.user!
    const work = await store.load(projectId)
    if (work === null) return res.json({ available: false })
    return res.json(userId === work.headAuditorId ? await headView(projectId, work) : await auditorView(projectId, work, userId))
  }))

  router.post('/projects/:id/work/preview', ...headOnly, handle(async (req, res) => {
    res.json((await weigh(String(req.params.id), req.body)).effects)
  }))

  router.put('/projects/:id/work', ...headOnly, handle(async (req, res) => {
    const projectId = String(req.params.id)
    const { revision, change, effects } = await weigh(projectId, req.body)
    await store.save(projectId, req.user!.userId, revision, change, effects)
    await moveToReviewWhenReady(projectId)
    const work = await store.load(projectId)
    if (work === null) throw WORK_ERRORS.unavailable()
    return res.json(await headView(projectId, work))
  }))

  /** The single-item switch of the Checklist tab. Also for a project that is not divided. */
  router.put('/projects/:id/work/items/:itemId', ...headOnly, handle(async (req, res) => {
    const projectId = String(req.params.id)
    const parsed = switchSchema.safeParse({ ...req.body, itemId: req.params.itemId })
    if (!parsed.success) throw new WorkError('Say which item to turn on or off.', 400)
    const { itemId, on } = parsed.data
    if (LOCKED_STATUSES.includes(await store.submissionStatus(projectId))) throw WORK_ERRORS.locked()
    const item = (await store.items(projectId)).find((i) => i.itemId === itemId)
    if (!item) throw WORK_ERRORS.unknownItem()
    await store.switchItem(item, on)
    await afterItemsSwitched(projectId)
    return res.json({ success: true })
  }))

  router.get('/projects/:id/auditor-results', ...headOnly, handle(async (req, res) => {
    const projectId = String(req.params.id)
    const [work, submissionStatus, items, allRows, everyone] = await Promise.all([
      store.load(projectId), store.submissionStatus(projectId), store.items(projectId), fetchAuditResults(projectId), store.members(projectId),
    ])
    // The head auditor is a member too, and is not an auditor of it. Answers the AI filled in are stored under them.
    const head = req.user!.userId
    const members = everyone.filter((userId) => userId !== head)
    const rows = allRows.filter((r) => r.filledByAi || r.userId !== head)
    const names = await fetchUserNames([...new Set([...members, ...rows.map((r) => r.userId)])])
    const on = new Set(items.filter((i) => i.on).map((i) => i.itemId))
    res.json({
      auditors: auditorSummaries({ work, submissionStatus, items, rows, members, nameOf: (userId) => names.get(userId) ?? 'Unknown' }),
      filledByAi: rows.filter((r) => r.filledByAi && on.has(r.itemId)).length,
    })
  }))

  return router
}
