import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryReview, type MemoryReview } from '../../../helpers/memoryReview.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

vi.hoisted(() => { process.env.JWT_SECRET = 'test-secret-that-is-long-enough-123456' })
const { signToken } = await import('../../../../src/middleware/auth.js')
const { createTracker } = await import('../../../../src/features/guidelineTracking/tracker.js')
const { createReview } = await import('../../../../src/features/guidelineTracking/review.js')
const { createTrackingRouter } = await import('../../../../src/features/guidelineTracking/routes.js')
const { WebsiteError } = await import('../../../../src/features/guidelineTracking/webDocument.js')
const { TrackingTablesMissingError } = await import('../../../../src/features/guidelineTracking/supabaseRepository.js')

const G = '11111111-1111-4111-8111-111111111111'
const FILE = 'https://regulator.test/code.pdf'
const bearer = (role: 'admin' | 'head_auditor' | 'auditor') => `Bearer ${signToken({ userId: `${role}-1`, userName: role, role })}`
const V1 = buildPdf([textPage(['1.1 Services should verify the age of each user.'])])
const V2 = buildPdf([textPage(['1.1 Services must verify the age of each user.'])])

let memory: MemoryTracking
let library: MemoryReview
let app: express.Express
let online: Buffer | null

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  memory = createMemoryTracking({ [G]: 'Code' })
  online = V1
  const web = {
    open: async (url: string) => {
      if (!online) throw new WebsiteError('The website refused the automated visit (HTTP 403).', 'refused')
      return { kind: 'pdf' as const, url, bytes: online }
    },
    printPage: async () => { throw new Error('not used') },
  }
  app = express()
  app.use(express.json())
  library = createMemoryReview([{
    itemId: 'i-1', itemDescription: 'Is age verified?', category: 'Age', severity: 'major', reference: '1.1', itemName: null, helpText: null, answerOptions: null,
    verbatimClauseText: 'Services should verify the age of each user.',
  }])
  const tracker = createTracker({ repo: memory.repo, files: memory.files, web })
  app.use('/api', createTrackingRouter(tracker, createReview({ repo: library.repo, compare: tracker.compare, ask: null })))
})
afterEach(() => vi.restoreAllMocks())

const base = `/api/guidelines/${G}`
const upload = (bytes: Buffer, query = 'fileName=code.pdf') =>
  request(app).post(`${base}/versions?${query}`).set('Authorization', bearer('admin')).set('Content-Type', 'application/pdf').send(bytes)
const track = (body: object = { url: FILE, mode: 'file', frequency: 'weekly' }) =>
  request(app).put(`${base}/tracking`).set('Authorization', bearer('admin')).send(body)

describe('who may do what', () => {
  it('needs a sign-in', async () => {
    expect((await request(app).get(`${base}/tracking`)).status).toBe(401)
  })
  it('lets a head auditor look but not change, and an auditor neither', async () => {
    expect((await request(app).get(`${base}/tracking`).set('Authorization', bearer('head_auditor'))).status).toBe(200)
    expect((await request(app).post(`${base}/tracking/check`).set('Authorization', bearer('head_auditor'))).status).toBe(403)
    expect((await request(app).get(`${base}/tracking`).set('Authorization', bearer('auditor'))).status).toBe(403)
  })
})

describe('tracking over HTTP', () => {
  it('tracks, finds the new version, compares and hands out the file', async () => {
    const started = await track()
    expect(started.status).toBe(200)
    expect(started.body.check.status).toBe('first_version')
    online = V2
    const checked = await request(app).post(`${base}/tracking/check`).set('Authorization', bearer('admin'))
    expect(checked.body.check.status).toBe('new_version')
    const [newer, older] = checked.body.state.versions
    expect(newer.storagePath).toBeUndefined()
    expect([typeof newer.preparing, older.preparing]).toEqual(['boolean', false])

    const diff = await request(app).get(`${base}/compare?from=${older.id}&to=${newer.id}`).set('Authorization', bearer('head_auditor'))
    expect(diff.status).toBe(200)
    expect(diff.body.counts.modified).toBe(1)
    // What the page needs to line the two documents up: rows (the top of the page, the reworded sentence, the rest),
    // where each page's text is, and gap marks.
    expect(diff.body.rows.map((r: { changeId: number | null }) => r.changeId)).toEqual([null, diff.body.changes[0].id, null])
    expect(diff.body.textBoxes).toEqual({ before: [expect.objectContaining({ page: 1 })], after: [expect.objectContaining({ page: 1 })] })
    expect(diff.body.changes[0].carets).toEqual([])

    const file = await request(app).get(`${base}/versions/${newer.id}/file`).set('Authorization', bearer('head_auditor')).buffer(true)
    expect(file.headers['content-type']).toContain('application/pdf')
    expect(Buffer.compare(file.body, V2)).toBe(0)

    const reviewed = await request(app).patch(`${base}/versions/${newer.id}`).set('Authorization', bearer('admin')).send({ reviewed: true })
    expect(reviewed.body.state.versions[0].reviewedAt).not.toBeNull()
    const overview = await request(app).get('/api/guideline-tracking').set('Authorization', bearer('admin'))
    expect(overview.body).toEqual([expect.objectContaining({ guidelineId: G, versionCount: 2, unreviewed: false })])
  })

  it('uploads a version, keeps its name readable, and deletes it', async () => {
    const res = await upload(V1, `fileName=${encodeURIComponent('kod amalan ünïcode.pdf')}&label=2024%20edition`)
    expect(res.status).toBe(201)
    expect(res.body.version).toMatchObject({ versionNo: 1, label: '2024 edition', fileName: 'kod amalan ünïcode.pdf', createdBy: 'admin-1' })
    const gone = await request(app).delete(`${base}/versions/${res.body.version.id}`).set('Authorization', bearer('admin'))
    expect(gone.body.state.versions).toEqual([])
  })

  it('explains what is wrong with a request', async () => {
    expect((await track({ url: 'ftp://x.test/a', mode: 'file', frequency: 'weekly' })).status).toBe(400)
    expect((await track({ url: FILE, mode: 'link', frequency: 'weekly' })).status).toBe(400)
    expect((await track({ url: FILE, mode: 'file', frequency: 'hourly' })).status).toBe(400)
    expect((await upload(Buffer.from('not a pdf'))).body.error).toMatch(/not a PDF/)
    expect((await request(app).post(`${base}/versions`).set('Authorization', bearer('admin')).send({ a: 1 })).status).toBe(400)
    expect((await request(app).get(`${base}/compare?from=x`).set('Authorization', bearer('admin'))).status).toBe(400)
  })

  it('passes on why a website could not be read', async () => {
    online = null
    const res = await track()
    expect(res.status).toBe(422)
    expect(res.body.error).toMatch(/403/)
  })

  it('refuses a file over the limit', async () => {
    const res = await upload(Buffer.alloc(31 * 1024 * 1024, 1))
    expect(res.status).toBe(413)
    expect(res.body.error).toMatch(/30 MB/)
  })

  it('says which migration to run when the tables are missing, and hides other errors', async () => {
    memory.repo.getSource = async () => { throw new TrackingTablesMissingError() }
    const missing = await request(app).get(`${base}/tracking`).set('Authorization', bearer('admin'))
    expect(missing.status).toBe(503)
    expect(missing.body.error).toMatch(/012_guideline_tracking/)
    memory.repo.getSource = async () => { throw new Error('password=hunter2') }
    const broken = await request(app).get(`${base}/tracking`).set('Authorization', bearer('admin'))
    expect(broken.status).toBe(500)
    expect(broken.body.error).not.toContain('hunter2')
  })
})

describe('checklist updates over HTTP', () => {
  const send = (method: 'get' | 'post', path: string, role: 'admin' | 'head_auditor' | 'auditor' = 'admin', body?: object) =>
    request(app)[method](`${base}${path}`).set('Authorization', bearer(role)).send(body)
  const twoVersions = async () => {
    const [a, b] = [await upload(V1), await upload(V2)]
    return { from: a.body.version.id as string, to: b.body.version.id as string }
  }

  it('says what each change means, and suggests, accepts and lists an update', async () => {
    const ids = await twoVersions()
    const diff = await send('get', `/compare?from=${ids.from}&to=${ids.to}`, 'head_auditor')
    expect(diff.body).toMatchObject({ unjudged: 0, canAsk: false, changes: [{ meaning: { direction: 'stricter', by: 'rules' } }] })
    // A duty word decides what the edit does, so it is not the same edit as anywhere else.
    expect(diff.body.changes[0]).toHaveProperty('editKey', null)
    expect((await send('post', '/compare/explain', 'head_auditor', ids)).body).toMatchObject({ problem: null, unjudged: 0 })

    const made = await send('post', '/checklist-updates', 'admin', ids)
    expect(made.body).toMatchObject({ found: 1, suggestions: [{ kind: 'edit', itemId: 'i-1', status: 'pending' }] })
    expect((await request(app).get('/api/guideline-tracking').set('Authorization', bearer('admin'))).body[0].pendingUpdates).toBe(1)
    const { id } = made.body.suggestions[0]
    const done = await send('post', `/checklist-updates/${id}/accept`, 'admin', { question: 'Is the age of every user verified?' })
    expect(done.body.suggestions[0]).toMatchObject({ status: 'accepted' })
    expect(done.body.suggestions[0].decidedBy).toBeUndefined()
    expect(library.items.get('i-1')).toMatchObject({ itemDescription: 'Is the age of every user verified?', verbatimClauseText: 'Services must verify the age of each user.' })
    expect((await send('post', `/checklist-updates/${id}/reject`)).status).toBe(409)
  })

  it('lets only an admin decide, and checks what is sent', async () => {
    const ids = await twoVersions()
    expect((await send('get', '/checklist-updates', 'head_auditor')).status).toBe(200)
    expect((await send('get', '/checklist-updates', 'auditor')).status).toBe(403)
    expect((await send('post', '/checklist-updates', 'head_auditor', ids)).status).toBe(403)
    expect((await send('post', '/checklist-updates', 'admin', { from: 'x' })).status).toBe(400)
    const { id } = (await send('post', '/checklist-updates', 'admin', ids)).body.suggestions[0]
    expect((await send('post', `/checklist-updates/${id}/accept`, 'head_auditor')).status).toBe(403)
    expect((await send('post', `/checklist-updates/${id}/accept`, 'admin', { question: ' ' })).status).toBe(400)
    expect((await send('post', `/checklist-updates/${id}/accept`, 'admin', { severity: 'huge' })).status).toBe(400)
    expect((await send('post', `/checklist-updates/${id}/reject`)).body.suggestions[0].status).toBe('rejected')
    expect((await send('post', '/checklist-updates/nope/reject')).status).toBe(404)
  })
})

describe('setting up', () => {
  it('tracks a blocked website for its reminders', async () => {
    online = null
    const seen = await request(app).post(`${base}/tracking/preview`).set('Authorization', bearer('admin')).send({ url: FILE })
    expect(seen.body).toMatchObject({ kind: 'blocked', url: FILE, reason: expect.stringMatching(/403/) })
    const started = await track({ url: FILE, mode: 'file', frequency: 'weekly', evenIfBlocked: true })
    expect(started.body).toMatchObject({ check: { status: 'failed' }, state: { source: { url: FILE }, versions: [] } })
  })
  it('suggests official addresses to admins only', async () => {
    const known = (role: 'admin' | 'head_auditor') => request(app).get('/api/guideline-tracking/known-sources').set('Authorization', bearer(role))
    expect((await known('head_auditor')).status).toBe(403)
    expect((await known('admin')).body).toEqual([])
  })
})

describe('adding a website for a new guideline', () => {
  let made: string[]
  beforeEach(() => {
    const names: Record<string, string> = { [G]: 'Code' }
    const own = createMemoryTracking(names)
    made = []
    const web = {
      open: async (url: string) => {
        if (!online) throw new WebsiteError('The website refused the automated visit (HTTP 403).', 'refused')
        return { kind: 'pdf' as const, url, bytes: online }
      },
      printPage: async () => { throw new Error('not used') },
    }
    const library = {
      create: async ({ name }: { name: string }) => { const id = `22222222-2222-4222-8222-22222222222${made.length}`; made.push(name); names[id] = name; return id },
      remove: async (id: string) => { delete names[id] },
    }
    const tracker = createTracker({ repo: own.repo, files: own.files, web, library })
    app = express()
    app.use(express.json())
    app.use('/api', createTrackingRouter(tracker, createReview({ repo: createMemoryReview([]).repo, compare: tracker.compare, ask: null })))
  })

  const NEW = { name: 'New Code', url: FILE, mode: 'file', frequency: 'weekly' }
  const create = (body: object, role: 'admin' | 'head_auditor' | 'auditor' = 'admin') =>
    request(app).post('/api/guideline-tracking/guidelines').set('Authorization', bearer(role)).send(body)
  const open = (body: object, role: 'admin' | 'head_auditor' | 'auditor' = 'admin') =>
    request(app).post('/api/guideline-tracking/preview').set('Authorization', bearer(role)).send(body)

  it('creates the guideline and tracks its address', async () => {
    const res = await create(NEW)
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ guidelineId: '22222222-2222-4222-8222-222222222220', check: { status: 'first_version' } })
    expect(res.body.state.versions).toHaveLength(1)
    expect(made).toEqual(['New Code'])
  })

  it('lets only an admin do it', async () => {
    expect((await request(app).post('/api/guideline-tracking/guidelines').send(NEW)).status).toBe(401)
    for (const role of ['head_auditor', 'auditor'] as const) {
      expect((await create(NEW, role)).status).toBe(403)
      expect((await open({ name: 'New Code', url: FILE }, role)).status).toBe(403)
    }
    expect(made).toEqual([])
  })

  it.each([
    ['no name', { ...NEW, name: undefined }],
    ['no address', { ...NEW, url: undefined }],
    ['an address that is not a web address', { ...NEW, url: 'not an address' }],
    ['no frequency', { ...NEW, frequency: undefined }],
    ['an unknown frequency', { ...NEW, frequency: 'hourly' }],
    ['a page link without its document', { ...NEW, mode: 'link' }],
  ])('refuses %s', async (_, body) => {
    expect((await create(body)).status).toBe(400)
    expect(made).toEqual([])
  })

  it('refuses a name that is already used', async () => {
    const res = await create({ ...NEW, name: ' code ' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('A guideline called "Code" is already in the library.')
  })

  it('opens an address for a new name, and says when the website refuses', async () => {
    expect((await open({ name: 'New Code', url: FILE })).body).toMatchObject({ kind: 'pdf', url: FILE, pageCount: 1 })
    online = null
    expect((await open({ name: 'New Code', url: FILE })).body).toMatchObject({ kind: 'blocked', url: FILE })
    expect((await open({ url: FILE })).status).toBe(400)
  })
})

describe('a possible new version over HTTP', () => {
  const possible = { url: 'https://regulator.test/code-v3-draft.pdf', label: 'Code version 3 draft', share: 0.32, foundAt: '2026-12-26T08:00:00.000Z' }
  beforeEach(async () => {
    await track()
    await memory.repo.patchSource(G, { possible })
  })

  it('is listed in the overview', async () => {
    const overview = await request(app).get('/api/guideline-tracking').set('Authorization', bearer('head_auditor'))
    expect(overview.body).toEqual([expect.objectContaining({ guidelineId: G, possible })])
  })

  it('is cleared by an admin with Not this one, and the new state comes back', async () => {
    const res = await request(app).delete(`${base}/tracking/possible`).set('Authorization', bearer('admin'))
    expect(res.status).toBe(200)
    expect(res.body.state.source.possible).toBeNull()
  })

  it('cannot be cleared by a head auditor', async () => {
    expect((await request(app).delete(`${base}/tracking/possible`).set('Authorization', bearer('head_auditor'))).status).toBe(403)
    expect((await memory.repo.getSource(G))?.possible).toEqual(possible)
  })

  it('says when the guideline does not exist', async () => {
    const res = await request(app).delete('/api/guidelines/22222222-2222-4222-8222-222222222222/tracking/possible').set('Authorization', bearer('admin'))
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('Guideline not found.')
  })
})
