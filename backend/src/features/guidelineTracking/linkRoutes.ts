import { Router } from 'express'
import { z } from 'zod'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import { handle, parse } from './http.js'
import type { GuidelineLink } from './linkGuideline.js'

const linkBody = z.object({ into: z.uuid('Choose the library checklist to link to.') }, 'Choose the library checklist to link to.')

/** Admins link a guideline without questions into a library checklist. */
export function createLinkRouter(link: Pick<GuidelineLink, 'candidates' | 'link'>): Router {
  const router = Router()
  const admin = [requireAuth, requireRole('admin')]
  const base = '/guidelines/:guidelineId/tracking'

  router.get(`${base}/link-candidates`, admin, handle(async (req, res) => {
    res.json(await link.candidates(req.params.guidelineId))
  }))

  router.post(`${base}/link`, admin, handle(async (req, res) => {
    const { into } = parse(linkBody, req.body ?? {})
    await link.link(req.params.guidelineId, into)
    res.json({ guidelineId: into })
  }))

  return router
}
