/** The head auditor sends questions back; everyone on the audit reads the send-backs they may see. */
import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import { requireProjectAccess, requireProjectOwner } from '../../middleware/projectAccess.js'
import { SendBackError, type ProjectGate } from './repository.js'
import type { SendBack } from './sendBack.js'

const NOT_VALID = 'The questions to send back are missing or not valid.'
/** The rules check the real limits and explain them; this only keeps a huge body out. */
const bodySchema = z.object({
  items: z.array(z.object({ itemId: z.string().uuid(), note: z.string().max(5_000) })).max(1_000),
})

type Handler = (req: Request, res: Response) => Promise<unknown>

const handle = (run: Handler) => (req: Request, res: Response, _next: NextFunction): void => {
  run(req, res).catch((error: unknown) => {
    if (error instanceof SendBackError) return res.status(error.status).json({ error: error.message })
    console.error('[send-back]', error)
    return res.status(500).json({ error: 'Something went wrong sending these questions back. Please try again.' })
  })
}

export function createSendBackRouter(sendBack: SendBack, project: Pick<ProjectGate, 'info'>): Router {
  const router = Router()

  router.post('/projects/:id/send-back', requireAuth, requireRole('head_auditor'), requireProjectOwner('id'), handle(async (req, res) => {
    const parsed = bodySchema.safeParse(req.body)
    if (!parsed.success) throw new SendBackError(NOT_VALID, 400)
    const result = await sendBack.send(req.params.id, req.user!.userId, parsed.data.items)
    return res.json({ success: true, ...result })
  }))

  router.get('/projects/:id/send-backs', requireAuth, requireProjectAccess('id'), handle(async (req, res) => {
    const userId = req.user!.userId
    const info = await project.info(req.params.id)
    const sendBacks = await sendBack.listFor(req.params.id, { userId, isHead: info?.headAuditorId === userId })
    return res.json({ sendBacks })
  }))

  return router
}
