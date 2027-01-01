import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

vi.hoisted(() => { process.env.JWT_SECRET = 'test-secret-that-is-long-enough-123456' })
const { signToken } = await import('../../../../src/middleware/auth.js')
const { createTracker } = await import('../../../../src/features/guidelineTracking/tracker.js')
const { createTrackingRouter } = await import('../../../../src/features/guidelineTracking/routes.js')
const { WebsiteError } = await import('../../../../src/features/guidelineTracking/webDocument.js')
const { TrackingTablesMissingError } = await import('../../../../src/features/guidelineTracking/supabaseRepository.js')

const G = '11111111-1111-4111-8111-111111111111'
const FILE = 'https://regulator.test/code.pdf'
const bearer = (role: 'admin' | 'head_auditor' | 'auditor') => `Bearer ${signToken({ userId: `${role}-1`, userName: role, role })}`
const V1 = buildPdf([textPage(['1.1 Services should verify the age of each user.'])])
const V2 = buildPdf([textPage(['1.1 Services must verify the age of each user.'])])

let memory: MemoryTracking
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
  const tracker = createTracker({ repo: memory.repo, files: memory.files, web })
  app.use('/api', createTrackingRouter(tracker))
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
    expect(checked.body.check).toMatchObject({ status: 'unchanged', detail: 'A changed file waits for your decision.' })
    expect(checked.body.state.versions).toHaveLength(1)
    const { body: { foundPdfs: [waiting] } } = await request(app).get(`${base}/found-pdfs`).set('Authorization', bearer('admin'))
    expect(waiting).toMatchObject({ url: FILE, status: 'waiting' })
    const use = (role: 'admin' | 'head_auditor') => request(app).post(`${base}/found-pdfs/${waiting.id}/use`).set('Authorization', bearer(role)).send({ as: 'newest' })
    expect((await use('head_auditor')).status).toBe(403)
    const [newer, older] = (await use('admin')).body.state.versions
    expect(newer.storagePath).toBeUndefined()
    expect(newer).not.toHaveProperty('preparing')
    expect(newer).not.toHaveProperty('followedUpAt')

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
    expect(overview.body[0]).not.toHaveProperty('pendingUpdates')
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
    expect(res.body).toEqual({ error: expect.stringMatching(/403/), problem: 'refused' })
    expect((await request(app).get(`${base}/tracking`).set('Authorization', bearer('admin'))).body).toMatchObject({ source: null, versions: [] })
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

describe('comparing over HTTP', () => {
  const compare = (query: string, role: 'admin' | 'head_auditor' | 'auditor' = 'admin') =>
    request(app).get(`${base}/compare?${query}`).set('Authorization', bearer(role))
  const twoVersions = async () => {
    const [a, b] = [await upload(V1), await upload(V2)]
    return `from=${a.body.version.id}&to=${b.body.version.id}`
  }

  it.each(['admin', 'head_auditor'] as const)('gives an %s both versions, the changes and how much is still in place', async (role) => {
    const { status, body } = await compare(await twoVersions(), role)
    expect(status).toBe(200)
    expect(body).toMatchObject({ before: { versionNo: 1 }, after: { versionNo: 2 }, counts: { modified: 1 }, inPlace: expect.any(Number) })
    expect(body.before).not.toHaveProperty('storagePath')
  })
  it('refuses an auditor', async () => {
    expect((await compare(await twoVersions(), 'auditor')).status).toBe(403)
  })
  it('holds no judgement of the changes', async () => {
    const { body } = await compare(await twoVersions())
    for (const field of ['unjudged', 'canAsk', 'problem']) expect(body).not.toHaveProperty(field)
    for (const field of ['meaning', 'editKey']) expect(body.changes[0]).not.toHaveProperty(field)
  })
  it('asks for two versions, and says when one does not exist', async () => {
    const missing = await compare('from=x')
    expect([missing.status, missing.body.error]).toEqual([400, 'Choose two versions to compare.'])
    const unknown = await compare((await twoVersions()).replace(/to=.*/, 'to=33333333-3333-4333-8333-333333333333'))
    expect(unknown.status).toBe(404)
    expect(unknown.body.error).toMatch(/does not exist/)
  })
  it('no longer answers the addresses of the old suggestions', async () => {
    const query = await twoVersions()
    expect((await request(app).get(`${base}/checklist-updates`).set('Authorization', bearer('admin'))).status).toBe(404)
    expect((await request(app).post(`${base}/compare/explain`).set('Authorization', bearer('admin')).send(Object.fromEntries(new URLSearchParams(query)))).status).toBe(404)
  })
})

describe('setting up', () => {
  it('shows that a website refuses, and does not add it, also when an old page asks for reminders', async () => {
    online = null
    const seen = await request(app).post(`${base}/tracking/preview`).set('Authorization', bearer('admin')).send({ url: FILE })
    expect(seen.body).toMatchObject({ kind: 'blocked', url: FILE, problem: 'refused', reason: expect.stringMatching(/403/) })
    expect((await track({ url: FILE, mode: 'file', frequency: 'weekly', evenIfBlocked: true })).status).toBe(422)
    expect((await request(app).get('/api/guideline-tracking').set('Authorization', bearer('admin'))).body).toEqual([])
  })
  it('changes the frequency, for admins only', async () => {
    const change = (body: object, role: 'admin' | 'head_auditor' | 'auditor' = 'admin') => request(app).patch(`${base}/tracking`).set('Authorization', bearer(role)).send(body)
    expect((await change({ frequency: 'daily' })).status).toBe(409)
    await track()
    const changed = await change({ frequency: 'daily' })
    expect([changed.status, changed.body.state.source.frequency]).toEqual([200, 'daily'])
    expect((await change({ frequency: 'hourly' })).body.error).toBe('Choose how often to check.')
    expect((await change({ frequency: 'weekly' }, 'head_auditor')).status).toBe(403)
    expect((await change({ frequency: 'weekly' }, 'auditor')).status).toBe(403)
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
    app.use('/api', createTrackingRouter(tracker))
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

  describe('from an uploaded PDF, without a website', () => {
    const fromPdf = (query: string, body: Buffer = V1, role: 'admin' | 'head_auditor' | 'auditor' = 'admin') =>
      request(app).post(`/api/guideline-tracking/guidelines/from-pdf?${query}`).set('Authorization', bearer(role)).set('Content-Type', 'application/pdf').send(body)
    const GOOD = 'name=New%20Code&fileName=code.pdf'

    it('creates the guideline with the PDF as version 1', async () => {
      const res = await fromPdf(`${GOOD}&label=2025%20edition`)
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({
        guidelineId: '22222222-2222-4222-8222-222222222220', version: { versionNo: 1, label: '2025 edition', origin: 'upload', createdBy: 'admin-1' },
        state: { source: null, versions: [{ versionNo: 1 }] },
      })
      expect(res.body.version).not.toHaveProperty('storagePath')
      expect(made).toEqual(['New Code'])
    })

    it('lets only an admin do it', async () => {
      expect((await request(app).post(`/api/guideline-tracking/guidelines/from-pdf?${GOOD}`).set('Content-Type', 'application/pdf').send(V1)).status).toBe(401)
      for (const role of ['head_auditor', 'auditor'] as const) expect((await fromPdf(GOOD, V1, role)).status).toBe(403)
      expect(made).toEqual([])
    })

    it.each([
      ['no name', 'fileName=code.pdf', V1, /Give the guideline a name/],
      ['no file name', 'name=New%20Code', V1, /file/i],
      ['no file', GOOD, Buffer.alloc(0), /Choose a PDF file/],
      ['a file that is no PDF', GOOD, Buffer.from('not a pdf'), /not a PDF/],
    ])('refuses %s', async (_, query, body, reason) => {
      const res = await fromPdf(query, body)
      expect(res.status).toBeGreaterThanOrEqual(400)
      expect(res.status).toBeLessThan(500)
      expect(res.body.error).toMatch(reason)
      expect(made).toEqual([])
    })

    it('refuses a file over the limit', async () => {
      const res = await fromPdf(GOOD, Buffer.alloc(31 * 1024 * 1024, 1))
      expect([res.status, made]).toEqual([413, []])
      expect(res.body.error).toMatch(/30 MB/)
    })
  })

  it('refuses a name that is already used', async () => {
    const res = await create({ ...NEW, name: ' code ' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('A guideline called "Code" is already in the library.')
  })

  it('opens an address for a new name, and says when the website refuses', async () => {
    expect((await open({ name: 'New Code', url: FILE })).body).toMatchObject({ kind: 'pdf', url: FILE, pageCount: 1 })
    online = null
    expect((await open({ name: 'New Code', url: FILE })).body).toMatchObject({ kind: 'blocked', url: FILE, problem: 'refused' })
    expect((await create(NEW)).status).toBe(422)
    expect(made).toEqual([])
    expect((await open({ url: FILE })).status).toBe(400)
  })
})

describe('uploading another document', () => {
  const rules = (topic: string) => Array.from({ length: 6 }, (_, i) => `${i + 1}. Every ${topic} ${'service office vessel school market library'.split(' ')[i]} must publish its own ${topic} plan with ${'names dates costs risks maps goals'.split(' ')[i]} inside.`)
  const page = (lines: string[]) => textPage(lines)
  const GUIDE = buildPdf([page(rules('safety'))])
  const SHORTER = buildPdf([page(rules('safety').slice(0, 2))])
  const OTHER = buildPdf([page(rules('fishing').map((l) => l.replace('must publish its own', 'may never sell any')))])
  const BIGGER = buildPdf([page(rules('safety')), ...['tax', 'mining', 'farming', 'forest', 'harbour', 'railway', 'museum', 'airport'].map((t) => page(rules(t).map((l) => l.replace('must publish its own', `shall keep one ${t}`))))])
  const saved = () => [...memory.versions.values()].length

  it('asks no question for the first PDF of a guideline', async () => {
    expect((await upload(OTHER)).status).toBe(201)
  })

  it.each([['shares less than half', OTHER, /only \d+% of the text/], ['only has the guideline in it as a small part', BIGGER, /small part/]])('asks first when it %s, and saves with "Upload anyway"', async (_, bytes, message) => {
    await upload(GUIDE)
    const res = await upload(bytes)
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ needsAnyway: true, share: expect.any(Number), error: expect.stringMatching(message) })
    expect(saved()).toBe(1)
    expect((await upload(bytes, 'fileName=code.pdf&anyway=true')).status).toBe(201)
    expect(saved()).toBe(2)
  })

  it('gives no false warning for a shorter, older edition as the earliest version', async () => {
    await upload(GUIDE)
    expect((await upload(SHORTER, 'fileName=old.pdf&placement=oldest')).status).toBe(201)
  })

  it('still refuses the same text, also with "Upload anyway"', async () => {
    await upload(GUIDE)
    const res = await upload(GUIDE, 'fileName=code.pdf&anyway=true')
    expect(res.status).toBe(409)
    expect(res.body.needsAnyway).toBeUndefined()
  })
})
