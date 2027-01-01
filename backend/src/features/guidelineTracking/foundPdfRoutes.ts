import type { RequestHandler, Router } from 'express'
import { z } from 'zod'
import type { FoundPdf } from './foundPdfRepository.js'
import { handle, parse } from './http.js'
import type { Tracker } from './tracker.js'

const useBody = z.object({ as: z.enum(['newest', 'oldest'], 'Choose whether it is the new version or an earlier one.') })

const shown = ({ textHash: _hash, guidelineId: _guideline, ...row }: FoundPdf & { isFollowed: boolean }) => row

/** The PDFs that checks found: everyone who reads the history sees them, admins decide. */
export function addFoundPdfRoutes(router: Router, tracker: Tracker, { reader, admin }: Record<'reader' | 'admin', RequestHandler[]>, stateOf: (guidelineId: string) => Promise<object>): void {
  const base = '/guidelines/:guidelineId/found-pdfs'
  const listOf = async (guidelineId: string) => ({ foundPdfs: (await tracker.foundPdfs(guidelineId)).map(shown) })

  router.get(base, reader, handle(async (req, res) => {
    res.json(await listOf(req.params.guidelineId))
  }))

  router.post(`${base}/:foundId/use`, admin, handle(async (req, res) => {
    const { guidelineId, foundId } = req.params
    await tracker.useFound(guidelineId, foundId, parse(useBody, req.body ?? {}).as, req.user!.userId)
    res.json({ ...await listOf(guidelineId), state: await stateOf(guidelineId) })
  }))

  router.post(`${base}/:foundId/dismiss`, admin, handle(async (req, res) => {
    await tracker.dismissFound(req.params.guidelineId, req.params.foundId)
    res.json(await listOf(req.params.guidelineId))
  }))

  router.post(`${base}/:foundId/back`, admin, handle(async (req, res) => {
    await tracker.bringBackFound(req.params.guidelineId, req.params.foundId)
    res.json(await listOf(req.params.guidelineId))
  }))
}
