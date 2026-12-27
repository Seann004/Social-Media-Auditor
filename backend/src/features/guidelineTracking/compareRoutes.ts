import type { RequestHandler, Router } from 'express'
import { z } from 'zod'
import { handle, parse, shownVersion } from './http.js'
import type { Tracker } from './tracker.js'

const versionId = z.uuid('Choose two versions to compare.')
const pair = z.object({ from: versionId, to: versionId })

/** What changed between two versions, as found in their texts. No AI is asked. */
export function addCompareRoutes(router: Router, compare: Tracker['compare'], reader: RequestHandler[]): void {
  router.get('/guidelines/:guidelineId/compare', reader, handle(async (req, res) => {
    const { from, to } = parse(pair, req.query)
    const { before, after, ...comparison } = await compare(req.params.guidelineId, from, to)
    res.json({ before: shownVersion(before), after: shownVersion(after), ...comparison })
  }))
}
