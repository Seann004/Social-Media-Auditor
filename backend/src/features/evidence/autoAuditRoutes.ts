/** The HTTP API of an audit of a whole checklist: what it would cost, starting it, and stopping it. */
import express, { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { requireSession, type Sessions } from '../auth/session.js'
import { APP_NOT_CONFIGURED } from './appRoutes.js'
import type { AuditData, ProjectAccess } from './auditData.js'
import { offerAudit, offerForNewProject, startAudit, stopAudit, type AutoAuditDeps } from './autoAuditStart.js'
import { API_REQUESTS_PER_MINUTE, APP_MAX_ITEMS_PER_RUN, MAX_BODY_SIZE } from './config.js'
import { fail, invalid, jsonErrorHandler, projectGate, route, sessionOf, userLimiter, validParams } from './routeSupport.js'
import { NEEDS_CLAUDE } from './runStart.js'
import { toRunView } from './views.js'

export interface AutoAuditRouterDeps extends Omit<AutoAuditDeps, 'audit'> {
  audit: AuditData
  sessions: Sessions
  /** Null when EVIDENCE_SECRET_KEY is not set: no account can be used then. */
  secretKey: Buffer | null
  /** False while audits of the whole checklist are switched off: none is offered or started. One that runs can still be stopped. */
  wholeAudit: boolean
  requestsPerMinute?: number
}

const AI_NOT_CONFIGURED = 'AI assessment is not configured on this server: set CLAUDE_API_KEY or GROQ_API_KEY.'
const WHOLE_AUDIT_OFF = `Checking the whole checklist at once is switched off for now. Pick up to ${APP_MAX_ITEMS_PER_RUN} items instead.`
const HEAD_AUDITORS_ONLY = 'Only a head auditor can create a project.'
const BOTH: readonly ProjectAccess[] = ['head_auditor', 'auditor']
/** More than any checklist has. */
const MAX_ITEMS_ASKED = 10_000
const MAX_PLATFORM_CHARS = 200

const startBody = z.object({ scope: z.enum(['all', 'unfinished']).default('all') })
const newProjectQuery = z.object({
  platform: z.string().trim().min(1).max(MAX_PLATFORM_CHARS),
  items: z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().max(MAX_ITEMS_ASKED)),
})

export function createAutoAuditRouter(deps: AutoAuditRouterDeps): Router {
  const router = Router()
  const common = [requireSession(deps.sessions), userLimiter(deps.requestsPerMinute ?? API_REQUESTS_PER_MINUTE), validParams]
  const json = express.json({ limit: MAX_BODY_SIZE })
  const { onProject } = projectGate(deps.audit)
  const notSetUp = deps.provider === null ? AI_NOT_CONFIGURED : deps.provider !== 'claude' ? NEEDS_CLAUDE : deps.secretKey === null ? APP_NOT_CONFIGURED : null
  const needsSetUp: RequestHandler = (_req, res, next) => {
    if (notSetUp === null) next()
    else fail(res, 503, notSetUp)
  }

  const isOffered = (status: 404 | 409): RequestHandler => (_req, res, next) => {
    if (deps.wholeAudit) next()
    else fail(res, status, WHOLE_AUDIT_OFF)
  }

  router.get(
    '/projects/:id/audit-offer',
    ...common,
    onProject(BOTH),
    isOffered(404),
    route(async (req, res) => {
      res.json(await offerAudit(deps, req.params.id, notSetUp))
    }),
  )

  // For the page that creates a project: there is no project to be on yet, so only the asker's own ones are looked at.
  router.get(
    '/evidence/audit-offer',
    ...common,
    isOffered(404),
    route(async (req, res) => {
      const { userId, role } = sessionOf(res)
      if (role !== 'head_auditor') return fail(res, 403, HEAD_AUDITORS_ONLY)
      const query = newProjectQuery.safeParse(req.query)
      if (!query.success) return invalid(res)
      res.json(await offerForNewProject(deps, userId, query.data, notSetUp))
    }),
  )

  router.post(
    '/projects/:id/audits',
    ...common,
    json,
    onProject(BOTH),
    isOffered(409),
    needsSetUp,
    route(async (req, res) => {
      const body = startBody.safeParse(req.body ?? {})
      if (!body.success) return invalid(res)
      const outcome = await startAudit(deps, req.params.id, sessionOf(res).userId, body.data.scope)
      if (outcome.ok) res.status(202).json({ run: toRunView(outcome.run) })
      else fail(res, outcome.status, outcome.error)
    }),
  )

  router.post(
    '/projects/:id/audits/:runId/stop',
    ...common,
    onProject(BOTH),
    route(async (req, res) => {
      const outcome = await stopAudit(deps, req.params.id, req.params.runId, sessionOf(res).userId)
      if (outcome.ok) res.status(202).json({})
      else fail(res, outcome.status, outcome.error)
    }),
  )

  router.use(jsonErrorHandler)
  return router
}
