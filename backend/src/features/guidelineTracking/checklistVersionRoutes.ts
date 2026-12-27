import type { RequestHandler, Router } from 'express'
import { z } from 'zod'
import type { ChecklistVersions } from './checklistVersions.js'
import { handle, parse } from './http.js'

/** Told when the draft was saved or discarded: an AI update that waited for its review is over then. */
export type ReviewEnd = (guidelineId: string, how: 'saved' | 'discarded') => Promise<void>

const SEVERITIES = ['critical', 'major', 'minor'] as const
const question = z.string().trim().min(1, 'Write the question of the checklist item.').max(2000, 'The question is too long.')
const category = z.string().trim().min(1, 'Write the category of the checklist item.').max(200, 'The category is too long.')
const severity = z.enum(SEVERITIES, 'Choose how severe it is.')
const reference = z.string().trim().max(200, 'The reference is too long.').transform((s) => s || null).nullable()

const editBody = z.object({
  itemDescription: question.optional(),
  category: category.optional(),
  severity: severity.optional(),
  reference: reference.optional(),
})
const newBody = z.object({ itemDescription: question, category, severity, reference: reference.default(null) })

/**
 * The library checklist's saved versions and the admins' draft. Everyone who reads guidelines sees the versions;
 * only admins change the draft, save it or restore an older version.
 */
export function addChecklistVersionRoutes(router: Router, versions: ChecklistVersions, { reader, admin }: Record<'reader' | 'admin', RequestHandler[]>, reviewEnded: ReviewEnd = async () => undefined): void {
  const base = '/guidelines/:guidelineId'
  const savedAnswer = async (guidelineId: string, saved: { id: string; number: string }) => ({ saved, list: await versions.list(guidelineId) })

  router.get(`${base}/checklist-versions`, reader, handle(async (req, res) => {
    res.json(await versions.list(req.params.guidelineId))
  }))

  router.get(`${base}/checklist-versions/:versionId/items`, reader, handle(async (req, res) => {
    res.json(await versions.items(req.params.guidelineId, req.params.versionId))
  }))

  router.get(`${base}/checklist-draft`, admin, handle(async (req, res) => {
    res.json(await versions.draft(req.params.guidelineId))
  }))

  router.patch(`${base}/checklist-draft/items/:itemId`, admin, handle(async (req, res) => {
    const { guidelineId, itemId } = req.params
    res.json(await versions.editItem(guidelineId, itemId, parse(editBody, req.body), req.user!.userId))
  }))

  router.post(`${base}/checklist-draft/items`, admin, handle(async (req, res) => {
    res.status(201).json(await versions.addItem(req.params.guidelineId, parse(newBody, req.body), req.user!.userId))
  }))

  router.delete(`${base}/checklist-draft/items/:itemId`, admin, handle(async (req, res) => {
    res.json(await versions.removeItem(req.params.guidelineId, req.params.itemId, req.user!.userId))
  }))

  router.post(`${base}/checklist-draft/items/:itemId/back`, admin, handle(async (req, res) => {
    res.json(await versions.bringBack(req.params.guidelineId, req.params.itemId, req.user!.userId))
  }))

  router.delete(`${base}/checklist-draft`, admin, handle(async (req, res) => {
    await versions.discard(req.params.guidelineId)
    await reviewEnded(req.params.guidelineId, 'discarded')
    res.json(await versions.draft(req.params.guidelineId))
  }))

  router.post(`${base}/checklist-draft/save`, admin, handle(async (req, res) => {
    const { guidelineId } = req.params
    const saved = await versions.save(guidelineId, req.user!.userId)
    await reviewEnded(guidelineId, 'saved')
    res.json(await savedAnswer(guidelineId, saved))
  }))

  router.post(`${base}/checklist-versions/:versionId/restore`, admin, handle(async (req, res) => {
    const { guidelineId, versionId } = req.params
    res.json(await savedAnswer(guidelineId, await versions.restore(guidelineId, versionId, req.user!.userId)))
  }))

  router.post(`${base}/checklist-versions/:versionId/edit`, admin, handle(async (req, res) => {
    const { guidelineId, versionId } = req.params
    res.json(await versions.draftFrom(guidelineId, versionId, req.user!.userId))
  }))
}
