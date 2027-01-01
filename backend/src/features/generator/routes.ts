/**
 * Admin-only routes for the generator's "Full document" mode: whether Claude is set up, start a background
 * job for a whole document, and read a job's state. Everything that can be refused is refused before a job
 * starts, so no paid request is made for it.
 */
import { Router, type Request, type Response } from 'express'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import { DEFAULT_CLAUDE_MODEL } from '../evidence/config.js'
import { WHOLE_DOCUMENT_MAX_CHARS, WHOLE_DOCUMENT_PRICES } from './config.js'
import { createGeneratorJobs, type GeneratorJobs } from './jobs.js'
import { extractWholeDocument } from './wholeDocument.js'

const LOST_JOB = 'This run is no longer on the server. It may have restarted. Start again.'

export interface GeneratorRouterDeps {
  env: Record<string, string | undefined>
  jobs?: GeneratorJobs
}

const claudeKey = (env: GeneratorRouterDeps['env']): string => (env.CLAUDE_API_KEY ?? '').trim()

export function createGeneratorRouter(deps: GeneratorRouterDeps): Router {
  const { env } = deps
  const jobs =
    deps.jobs ??
    createGeneratorJobs({ run: (input, onProgress) => extractWholeDocument({ apiKey: claudeKey(env), ...input, onProgress }) })
  const router = Router()
  const adminOnly = [requireAuth, requireRole('admin')]

  router.get('/generator/whole-document/info', ...adminOnly, (_req: Request, res: Response) => {
    res.json({
      available: claudeKey(env) !== '',
      model: DEFAULT_CLAUDE_MODEL,
      inputPerMTok: WHOLE_DOCUMENT_PRICES.inputPerMTok,
      outputPerMTok: WHOLE_DOCUMENT_PRICES.outputPerMTok,
      maxChars: WHOLE_DOCUMENT_MAX_CHARS,
    })
  })

  router.post('/generator/whole-document', ...adminOnly, (req: Request, res: Response) => {
    if (claudeKey(env) === '') return res.status(503).json({ error: 'Claude is not set up on the server.' })
    const { text, platform } = (req.body ?? {}) as { text?: unknown; platform?: unknown }
    if (typeof text !== 'string' || text.trim() === '') return res.status(400).json({ error: 'Send the document text to read.' })
    if (platform !== undefined && typeof platform !== 'string') return res.status(400).json({ error: 'The platform must be text.' })
    if (text.length > WHOLE_DOCUMENT_MAX_CHARS) {
      return res.status(413).json({
        error: `This document is too long to read in one request (${text.length.toLocaleString('en-US')} characters, at most ${WHOLE_DOCUMENT_MAX_CHARS.toLocaleString('en-US')}).`,
      })
    }
    const named = platform?.trim()
    const started = jobs.start(req.user!.userId, named ? { text, platform: named } : { text })
    if (started.alreadyRunning) return res.status(200).json({ jobId: started.jobId, alreadyRunning: true })
    return res.status(202).json({ jobId: started.jobId })
  })

  router.get('/generator/whole-document/:jobId', ...adminOnly, (req: Request, res: Response) => {
    const view = jobs.get(req.user!.userId, String(req.params.jobId))
    if (view === null) return res.status(404).json({ error: LOST_JOB })
    return res.json(view)
  })

  return router
}
