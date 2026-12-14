import type { RequestHandler, Router } from 'express'
import { z } from 'zod'
import { handle, parse, shownVersion } from './http.js'
import type { JudgedComparison, Review } from './review.js'
import type { Suggestion } from './reviewRepository.js'

const SEVERITIES = ['critical', 'major', 'minor'] as const
const versionId = z.uuid('Choose two versions to compare.')
const pair = z.object({ from: versionId, to: versionId })
const acceptBody = z.object({
  question: z.string().trim().min(1, 'Write the question of the checklist item.').max(2000, 'The question is too long.').optional(),
  clauseText: z.string().trim().max(20_000, 'The clause text is too long.').transform((s) => s || null).nullable().optional(),
  category: z.string().trim().min(1, 'Write the category of the checklist item.').max(200, 'The category is too long.').optional(),
  severity: z.enum(SEVERITIES, 'Choose how severe it is.').optional(),
})

const shownComparison = ({ before, after, ...rest }: JudgedComparison) => ({ before: shownVersion(before), after: shownVersion(after), ...rest })
const shownSuggestion = ({ decidedBy: _by, ...suggestion }: Suggestion) => suggestion

/** Comparisons with what each change means, and the checklist updates they lead to. */
export function addReviewRoutes(router: Router, review: Review, { reader, admin }: Record<'reader' | 'admin', RequestHandler[]>): void {
  const base = '/guidelines/:guidelineId'
  const listOf = async (guidelineId: string) => ({ suggestions: (await review.list(guidelineId)).map(shownSuggestion) })

  router.get(`${base}/compare`, reader, handle(async (req, res) => {
    const { from, to } = parse(pair, req.query)
    res.json(shownComparison(await review.compare(req.params.guidelineId, from, to)))
  }))

  // Asks AI about the changes that fixed rules cannot judge. The answers are kept, so each is asked once.
  router.post(`${base}/compare/explain`, reader, handle(async (req, res) => {
    const { from, to } = parse(pair, req.body)
    const { problem, ...comparison } = await review.explain(req.params.guidelineId, from, to)
    res.json({ ...shownComparison(comparison), problem })
  }))

  router.get(`${base}/checklist-updates`, reader, handle(async (req, res) => {
    res.json(await listOf(req.params.guidelineId))
  }))

  router.post(`${base}/checklist-updates`, admin, handle(async (req, res) => {
    const { from, to } = parse(pair, req.body)
    const { suggestions, problem } = await review.suggest(req.params.guidelineId, from, to)
    res.json({ found: suggestions.length, problem, ...(await listOf(req.params.guidelineId)) })
  }))

  router.post(`${base}/checklist-updates/:suggestionId/accept`, admin, handle(async (req, res) => {
    const { guidelineId, suggestionId } = req.params
    await review.accept(guidelineId, suggestionId, parse(acceptBody, req.body ?? {}), req.user!.userId)
    res.json(await listOf(guidelineId))
  }))

  router.post(`${base}/checklist-updates/:suggestionId/reject`, admin, handle(async (req, res) => {
    const { guidelineId, suggestionId } = req.params
    await review.reject(guidelineId, suggestionId, req.user!.userId)
    res.json(await listOf(guidelineId))
  }))
}
