import express from 'express'
import request from 'supertest'
import { beforeEach, expect, it, vi } from 'vitest'
import { createMemoryNotifications, type MemoryNotifications } from '../../../helpers/memoryNotifications.js'

vi.hoisted(() => { process.env.JWT_SECRET = 'test-secret-that-is-long-enough-123456' })
const { signToken } = await import('../../../../src/middleware/auth.js')
const { createNotifier } = await import('../../../../src/features/notifications/notifier.js')
const { createNotificationRouter } = await import('../../../../src/features/notifications/routes.js')

const person = (userId: string) => ({ userId, userName: userId, userEmail: '' })
const bearer = (userId: string) => `Bearer ${signToken({ userId, userName: userId, role: 'admin' })}`
let memory: MemoryNotifications
let app: express.Express

beforeEach(async () => {
  memory = createMemoryNotifications([person('a'), person('b')])
  const notifier = createNotifier({ repo: memory.repo, appUrl: 'https://app.test', mailer: null })
  for (const n of [1, 2]) await notifier.notify([person('a'), person('b')], { guidelineId: null, kind: 'blocked', title: `T${n}`, body: 'B', link: '/x', eventKey: `e${n}` })
  app = express()
  app.use(express.json())
  app.use('/api', createNotificationRouter(memory.repo))
})

it('shows each person their own notices, and needs a sign-in', async () => {
  expect((await request(app).get('/api/notifications')).status).toBe(401)
  const res = await request(app).get('/api/notifications').set('Authorization', bearer('a'))
  expect(res.body.unread).toBe(2)
  expect(res.body.notifications).toHaveLength(2)
  expect(Object.keys(res.body.notifications[0]).sort()).toEqual(['body', 'createdAt', 'id', 'kind', 'link', 'readAt', 'title'])
})

it('marks only your own as read: one of them, or all', async () => {
  const [first, second] = [...memory.rows.values()].filter((n) => n.userId === 'a')
  const others = [...memory.rows.values()].find((n) => n.userId === 'b')!
  const one = await request(app).post('/api/notifications/read').set('Authorization', bearer('a')).send({ ids: [first.id, others.id] })
  expect(one.body.unread).toBe(1)
  expect(memory.rows.get(others.id)?.readAt).toBeNull()
  expect((await request(app).post('/api/notifications/read').set('Authorization', bearer('a')).send({ ids: 'x' })).status).toBe(400)
  expect((await request(app).post('/api/notifications/read').set('Authorization', bearer('a')).send({ all: true })).body.unread).toBe(0)
  expect(memory.rows.get(second.id)?.readAt).not.toBeNull()
})
