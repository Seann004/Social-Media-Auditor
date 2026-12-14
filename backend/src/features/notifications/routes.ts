import { Router, type RequestHandler, type Request, type Response } from 'express'
import { z } from 'zod'
import { requireAuth } from '../../middleware/auth.js'
import type { Notification, NotificationRepository } from './repository.js'

const SHOWN = 30
const readBody = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(z.uuid()).min(1).max(100) })])

const shown = ({ id, kind, title, body, link, readAt, createdAt }: Notification) => ({ id, kind, title, body, link, readAt, createdAt })

const handle = (work: (req: Request, res: Response) => Promise<void>): RequestHandler => (req, res) => {
  work(req, res).catch((err: unknown) => {
    console.error('[notifications] A request failed:', err instanceof Error ? err.message : err)
    res.status(500).json({ error: 'Something went wrong with the notifications. Please try again.' })
  })
}

/** Everyone reads their own notices, and nobody else's. */
export function createNotificationRouter(repo: NotificationRepository): Router {
  const router = Router()
  const answer = async (userId: string, res: Response) => {
    const [notifications, unread] = await Promise.all([repo.listFor(userId, SHOWN), repo.countUnread(userId)])
    res.json({ notifications: notifications.map(shown), unread })
  }

  router.get('/notifications', requireAuth, handle((req, res) => answer(req.user!.userId, res)))

  router.post('/notifications/read', requireAuth, handle(async (req, res) => {
    const body = readBody.safeParse(req.body)
    if (!body.success) {
      res.status(400).json({ error: 'Say which notifications were read.' })
      return
    }
    await repo.markRead(req.user!.userId, 'ids' in body.data ? body.data.ids : null, new Date().toISOString())
    await answer(req.user!.userId, res)
  }))
  return router
}
