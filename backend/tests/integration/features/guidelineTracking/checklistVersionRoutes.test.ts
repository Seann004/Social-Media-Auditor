import express, { Router } from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VersionItem } from '../../../../src/features/guidelineTracking/checklistVersionRepository.js'
import { createMemoryChecklistVersions, type MemoryChecklistVersions } from '../../../helpers/memoryChecklistVersions.js'

vi.hoisted(() => { process.env.JWT_SECRET = 'test-secret-that-is-long-enough-123456' })
const { signToken, requireAuth, requireRole } = await import('../../../../src/middleware/auth.js')
const { createChecklistVersions } = await import('../../../../src/features/guidelineTracking/checklistVersions.js')
const { addChecklistVersionRoutes } = await import('../../../../src/features/guidelineTracking/checklistVersionRoutes.js')

const G = '11111111-1111-4111-8111-111111111111'
const bearer = (role: 'admin' | 'head_auditor' | 'auditor') => `Bearer ${signToken({ userId: `${role}-1`, userName: role, role })}`
const item = (itemId: string, itemDescription: string, category = 'Age'): VersionItem => ({
  itemId, itemDescription, category, severity: 'major', reference: null, itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null,
})

let memory: MemoryChecklistVersions
let app: express.Express

beforeEach(() => {
  memory = createMemoryChecklistVersions()
  memory.live.set(G, [item('a', 'Is age checked?'), item('b', 'Is data minimised?', 'Data')])
  memory.liveCategories.set(G, ['Age', 'Data'])
  memory.versionText.set(G, '1.0 (Excel Import)')
  const versions = createChecklistVersions({ repo: memory.repo, tracking: { listVersions: async () => [] } })
  const router = Router()
  addChecklistVersionRoutes(router, versions, {
    reader: [requireAuth, requireRole('admin', 'head_auditor')],
    admin: [requireAuth, requireRole('admin')],
  })
  app = express()
  app.use(express.json())
  app.use('/api', router)
})

const base = `/api/guidelines/${G}`
const as = (role: 'admin' | 'head_auditor' | 'auditor') => ({
  get: (path: string) => request(app).get(`${base}${path}`).set('Authorization', bearer(role)),
  post: (path: string, body: object = {}) => request(app).post(`${base}${path}`).set('Authorization', bearer(role)).send(body),
  patch: (path: string, body: object) => request(app).patch(`${base}${path}`).set('Authorization', bearer(role)).send(body),
  del: (path: string) => request(app).delete(`${base}${path}`).set('Authorization', bearer(role)),
})

describe('reading', () => {
  it('lets a head auditor list the versions and fetch one version\'s questions', async () => {
    const list = await as('head_auditor').get('/checklist-versions')
    expect(list.status).toBe(200)
    expect(list.body.versions.map((v: { number: string }) => v.number)).toEqual(['1.0'])
    const one = await as('head_auditor').get(`/checklist-versions/${list.body.versions[0].id}/items`)
    expect(one.status).toBe(200)
    expect(one.body.number).toBe('1.0')
    expect(one.body.items.map((i: VersionItem) => i.itemId)).toEqual(['a', 'b'])
  })

  it('refuses an auditor and someone not signed in', async () => {
    expect((await as('auditor').get('/checklist-versions')).status).toBe(403)
    expect((await request(app).get(`${base}/checklist-versions`)).status).toBe(401)
  })

  it('answers 404 for a version that does not exist', async () => {
    expect((await as('admin').get('/checklist-versions/nope/items')).status).toBe(404)
  })
})

describe('the draft', () => {
  it('refuses every change from a head auditor', async () => {
    const head = as('head_auditor')
    const answers = await Promise.all([
      head.get('/checklist-draft'),
      head.patch('/checklist-draft/items/a', { itemDescription: 'x?' }),
      head.post('/checklist-draft/items', { itemDescription: 'x?', category: 'Age', severity: 'major' }),
      head.del('/checklist-draft/items/a'),
      head.post('/checklist-draft/items/a/back'),
      head.del('/checklist-draft'),
      head.post('/checklist-draft/save'),
      head.post('/checklist-versions/x/restore'),
      head.post('/checklist-versions/x/edit'),
    ])
    expect(answers.map((a) => a.status)).toEqual([403, 403, 403, 403, 403, 403, 403, 403, 403])
  })

  it('edits, adds, removes, brings back, saves and restores, answering with the new state', async () => {
    const admin = as('admin')
    const edited = await admin.patch('/checklist-draft/items/a', { itemDescription: 'Is age verified?' })
    expect(edited.status).toBe(200)
    expect(edited.body.items.find((i: { itemId: string }) => i.itemId === 'a').status).toBe('edited')

    const added = await admin.post('/checklist-draft/items', { itemDescription: 'Is there a report button?', category: 'Safety', severity: 'critical', reference: '' })
    expect(added.status).toBe(201)
    expect(added.body.changes.added).toBe(1)

    const removed = await admin.del('/checklist-draft/items/b')
    expect(removed.body.removed.map((i: { itemId: string }) => i.itemId)).toEqual(['b'])
    const back = await admin.post('/checklist-draft/items/b/back')
    expect(back.body.removed).toEqual([])

    const saved = await admin.post('/checklist-draft/save')
    expect(saved.status).toBe(200)
    expect(saved.body.saved.number).toBe('1.1')
    expect(saved.body.list.versions.map((v: { number: string }) => v.number)).toEqual(['1.1', '1.0'])

    const first = saved.body.list.versions[1].id
    const restored = await admin.post(`/checklist-versions/${first}/restore`)
    expect(restored.status).toBe(200)
    expect(restored.body.saved.number).toBe('1.2')
    expect(memory.versionText.get(G)).toBe('1.2 (Excel Import)')
  })

  it('discards the draft', async () => {
    const admin = as('admin')
    await admin.del('/checklist-draft/items/b')
    const discarded = await admin.del('/checklist-draft')
    expect(discarded.status).toBe(200)
    expect(discarded.body.hasChanges).toBe(false)
    expect(memory.drafts.size).toBe(0)
  })

  it.each([
    [{ itemDescription: '   ' }, 'Write the question of the checklist item.'],
    [{ itemDescription: 'x'.repeat(2001) }, 'The question is too long.'],
    [{ category: 'x'.repeat(201) }, 'The category is too long.'],
    [{ severity: 'huge' }, 'Choose how severe it is.'],
  ])('refuses a bad edit %j with a plain message', async (body, message) => {
    const answer = await as('admin').patch('/checklist-draft/items/a', body)
    expect(answer.status).toBe(400)
    expect(answer.body.error).toBe(message)
  })

  it('refuses a new question with no text or category', async () => {
    const answer = await as('admin').post('/checklist-draft/items', { itemDescription: '', category: 'Age', severity: 'major' })
    expect(answer.status).toBe(400)
    expect((await as('admin').post('/checklist-draft/items', { itemDescription: 'x?', category: ' ', severity: 'major' })).body.error)
      .toBe('Write the category of the checklist item.')
  })

  it('answers 409 with the message when there is nothing to save or the restore is refused', async () => {
    const admin = as('admin')
    const nothing = await admin.post('/checklist-draft/save')
    expect([nothing.status, nothing.body.error]).toEqual([409, 'There are no changes to save.'])
    const current = (await admin.get('/checklist-versions')).body.versions[0].id
    const same = await admin.post(`/checklist-versions/${current}/restore`)
    expect([same.status, same.body.error]).toEqual([409, 'This version is already the current checklist.'])
  })

  it('starts the draft from an older version, and refuses while there are unsaved changes', async () => {
    const admin = as('admin')
    await admin.patch('/checklist-draft/items/a', { itemDescription: 'Is age verified?' })
    const saved = await admin.post('/checklist-draft/save')
    const first = saved.body.list.versions[1].id
    const started = await admin.post(`/checklist-versions/${first}/edit`)
    expect(started.status).toBe(200)
    expect(started.body.next).toBe('1.2')
    expect(started.body.items.find((i: { itemId: string }) => i.itemId === 'a').itemDescription).toBe('Is age checked?')
    await admin.patch('/checklist-draft/items/b', { itemDescription: 'Unsaved?' })
    const refused = await admin.post(`/checklist-versions/${first}/edit`)
    expect([refused.status, refused.body.error]).toEqual([409, 'Save or discard your changes first.'])
  })
})
