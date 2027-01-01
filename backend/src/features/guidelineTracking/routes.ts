import express, { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import type { UpdateJobs } from '../checklistUpdate/jobs.js'
import { addChecklistUpdateRoutes } from '../checklistUpdate/routes.js'
import { addChecklistVersionRoutes } from './checklistVersionRoutes.js'
import type { ChecklistVersions } from './checklistVersions.js'
import { addCompareRoutes } from './compareRoutes.js'
import { MAX_DOCUMENT_BYTES } from './config.js'
import { addFoundPdfRoutes } from './foundPdfRoutes.js'
import { answerError, handle, parse, shownVersion } from './http.js'
import { knownSourceFor } from './knownSources.js'
import { TrackingError, type Tracker, type TrackingState } from './tracker.js'

const MAX_URL_CHARS = 2000
const MAX_LABEL_CHARS = 80

const webAddress = z
  .string()
  .trim()
  .max(MAX_URL_CHARS, 'The web address is too long.')
  .refine((url) => URL.canParse(url) && /^https?:$/.test(new URL(url).protocol), 'Enter a full web address that starts with https://.')
const label = z.string().trim().max(MAX_LABEL_CHARS, `The name can have at most ${MAX_LABEL_CHARS} characters.`).transform((s) => s || null)

const previewBody = z.object({ url: webAddress })
const guidelineName = z.string('Give the guideline a name.')
const frequency = z.enum(['daily', 'weekly', 'monthly', 'manual'], 'Choose how often to check.')
const frequencyBody = z.object({ frequency })
const trackBody = z
  .object({
    url: webAddress,
    mode: z.enum(['file', 'link', 'page'], 'Choose what to track.'),
    documentUrl: webAddress.optional(),
    frequency,
  })
  .refine((b) => b.mode !== 'link' || b.documentUrl !== undefined, 'Choose which document on the page to track.')
const uploadQuery = z.object({
  fileName: z.string('The file has no name.').trim().min(1, 'The file has no name.').max(300, 'The file name is too long.'),
  label: label.optional(),
  placement: z.enum(['newest', 'oldest']).default('newest'),
  anyway: z.literal('true').optional(),
  madeChecklist: z.literal('true').optional(),
})
const newUploadQuery = uploadQuery.pick({ fileName: true, label: true }).extend({ name: guidelineName })
const editBody = z.object({ label: label.optional(), reviewed: z.boolean().optional() })

const shownState = ({ source, versions, checks }: TrackingState) => {
  const { knownUrls: _known, createdBy: _by, ...shown } = source ?? { knownUrls: [], createdBy: null }
  return { source: source ? shown : null, versions: versions.map(shownVersion), checks }
}

const pdfBody = express.raw({ type: 'application/pdf', limit: MAX_DOCUMENT_BYTES })
function pdfOf(body: unknown): Buffer {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new TrackingError(400, 'Choose a PDF file to upload.')
  return body
}

/** Admins set tracking up and change versions. Head auditors read the history and compare. */
export function createTrackingRouter(tracker: Tracker, versions?: ChecklistVersions, updates?: UpdateJobs): Router {
  const router = Router()
  const reader = [requireAuth, requireRole('admin', 'head_auditor')]
  const admin = [requireAuth, requireRole('admin')]
  const base = '/guidelines/:guidelineId'
  const stateOf = async (guidelineId: string) => shownState(await tracker.state(guidelineId))

  router.get('/guideline-tracking', reader, handle(async (_req, res) => {
    res.json(await tracker.overview())
  }))

  // Where the regulators publish the guidelines this app knows, for the ones that have no version yet.
  router.get('/guideline-tracking/known-sources', admin, handle(async (_req, res) => {
    const guidelines = await tracker.guidelines()
    res.json(guidelines.flatMap(({ guidelineId, guidelineName }) => {
      const source = knownSourceFor(guidelineName)
      return source ? [{ guidelineId, ...source }] : []
    }))
  }))

  // A website for a guideline that is not in the library yet: the guideline is made once its address works.
  router.post('/guideline-tracking/preview', admin, handle(async (req, res) => {
    const { name, url } = parse(z.object({ name: guidelineName, url: webAddress }), req.body)
    res.json(await tracker.previewNew(name, url))
  }))

  router.post('/guideline-tracking/guidelines', admin, handle(async (req, res) => {
    const { name, ...request } = parse(z.intersection(z.object({ name: guidelineName }), trackBody), req.body)
    const { guidelineId, check } = await tracker.trackNew(name, request, req.user!.userId)
    res.status(201).json({ guidelineId, check, state: await stateOf(guidelineId) })
  }))

  // A guideline whose website cannot be checked: it is made from its PDF, and no website is tracked.
  router.post('/guideline-tracking/guidelines/from-pdf', admin, pdfBody, handle(async (req, res) => {
    const { name, fileName, label: versionName } = parse(newUploadQuery, req.query)
    const { guidelineId, version } = await tracker.createFromUpload(name, { bytes: pdfOf(req.body), fileName, label: versionName ?? null }, req.user!.userId)
    res.status(201).json({ guidelineId, version: shownVersion(version), state: await stateOf(guidelineId) })
  }))

  router.get(`${base}/tracking`, reader, handle(async (req, res) => {
    res.json(await stateOf(req.params.guidelineId))
  }))

  router.post(`${base}/tracking/preview`, admin, handle(async (req, res) => {
    res.json(await tracker.preview(req.params.guidelineId, parse(previewBody, req.body).url))
  }))

  router.put(`${base}/tracking`, admin, handle(async (req, res) => {
    const { guidelineId } = req.params
    const check = await tracker.track(guidelineId, parse(trackBody, req.body), req.user!.userId)
    res.json({ check, state: await stateOf(guidelineId) })
  }))

  router.patch(`${base}/tracking`, admin, handle(async (req, res) => {
    await tracker.setFrequency(req.params.guidelineId, parse(frequencyBody, req.body).frequency)
    res.json({ state: await stateOf(req.params.guidelineId) })
  }))

  router.delete(`${base}/tracking`, admin, handle(async (req, res) => {
    await tracker.untrack(req.params.guidelineId)
    res.json({ state: await stateOf(req.params.guidelineId) })
  }))

  router.post(`${base}/tracking/check`, admin, handle(async (req, res) => {
    const { guidelineId } = req.params
    const check = await tracker.check(guidelineId, 'manual')
    res.json({ check, state: await stateOf(guidelineId) })
  }))

  router.post(`${base}/versions`, admin, pdfBody, handle(async (req, res) => {
    const { guidelineId } = req.params
    const { fileName, label: name, placement, anyway, madeChecklist } = parse(uploadQuery, req.query)
    const version = await tracker.upload(guidelineId, { bytes: pdfOf(req.body), fileName, label: name ?? null, placement, anyway: anyway === 'true' }, req.user!.userId)
    if (madeChecklist) await versions?.setMadeFrom(guidelineId, version.id)
    res.status(201).json({ version: shownVersion(version), state: await stateOf(guidelineId) })
  }))

  router.patch(`${base}/versions/:versionId`, admin, handle(async (req, res) => {
    await tracker.editVersion(req.params.guidelineId, req.params.versionId, parse(editBody, req.body))
    res.json({ state: await stateOf(req.params.guidelineId) })
  }))

  router.delete(`${base}/versions/:versionId`, admin, handle(async (req, res) => {
    await tracker.removeVersion(req.params.guidelineId, req.params.versionId)
    res.json({ state: await stateOf(req.params.guidelineId) })
  }))

  router.get(`${base}/versions/:versionId/file`, reader, handle(async (req, res) => {
    const { version, bytes } = await tracker.file(req.params.guidelineId, req.params.versionId)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(version.fileName)}`)
    // A saved version never changes.
    res.setHeader('Cache-Control', 'private, max-age=86400')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.end(bytes)
  }))

  addFoundPdfRoutes(router, tracker, { reader, admin }, stateOf)
  addCompareRoutes(router, tracker.compare, reader)
  if (versions) addChecklistVersionRoutes(router, versions, { reader, admin }, updates?.finishReview)
  if (versions && updates) addChecklistUpdateRoutes(router, updates, versions, { reader, admin })

  // The body parser refuses an oversized upload before the handler runs.
  router.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent || (err as { type?: string } | null)?.type !== 'entity.too.large') next(err)
    else answerError(err, res)
  })
  return router
}
