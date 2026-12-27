import type { RequestHandler, Router } from 'express'
import { z } from 'zod'
import type { ChecklistVersions } from '../guidelineTracking/checklistVersions.js'
import { handle, parse } from '../guidelineTracking/http.js'
import type { UpdateJobs } from './jobs.js'

const startBody = z.object({
  kind: z.enum(['update', 'create'], 'Choose whether to update or create the checklist.'),
  fromVersionId: z.string().min(1).optional(),
  toVersionId: z.string('Choose a PDF version.').min(1, 'Choose a PDF version.'),
})
const removalBody = z.object({ decision: z.enum(['remove', 'keep'], 'Choose whether to remove or keep the question.') })

/** Admins start an update of the checklist and review it. Head auditors only see that there is one. */
export function addChecklistUpdateRoutes(router: Router, jobs: UpdateJobs, versions: ChecklistVersions, { reader, admin }: Record<'reader' | 'admin', RequestHandler[]>): void {
  const base = '/guidelines/:guidelineId/checklist-update'
  const reviewed = async (guidelineId: string) => ({ update: await jobs.latest(guidelineId), draft: await versions.draft(guidelineId) })

  router.get(base, reader, handle(async (req, res) => {
    const update = await jobs.latest(req.params.guidelineId)
    res.json({ update: update && req.user!.role !== 'admin' ? { ...update, result: null, usage: {} } : update })
  }))

  router.post(base, admin, handle(async (req, res) => {
    const { job, started } = await jobs.start(req.params.guidelineId, parse(startBody, req.body), req.user!.userId)
    res.status(started ? 202 : 200).json({ update: job })
  }))

  router.post(`${base}/items/:itemId/undo`, admin, handle(async (req, res) => {
    const { guidelineId, itemId } = req.params
    await jobs.undo(guidelineId, itemId, req.user!.userId)
    res.json(await reviewed(guidelineId))
  }))

  router.post(`${base}/items/:itemId/redo`, admin, handle(async (req, res) => {
    const { guidelineId, itemId } = req.params
    await jobs.redo(guidelineId, itemId, req.user!.userId)
    res.json(await reviewed(guidelineId))
  }))

  router.post(`${base}/items/:itemId/removal`, admin, handle(async (req, res) => {
    const { guidelineId, itemId } = req.params
    await jobs.decide(guidelineId, itemId, parse(removalBody, req.body).decision, req.user!.userId)
    res.json(await reviewed(guidelineId))
  }))
}
