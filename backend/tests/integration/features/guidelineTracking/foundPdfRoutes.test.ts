import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

vi.hoisted(() => { process.env.JWT_SECRET = 'test-secret-that-is-long-enough-123456' })
const { signToken } = await import('../../../../src/middleware/auth.js')
const { createTracker } = await import('../../../../src/features/guidelineTracking/tracker.js')
const { createTrackingRouter } = await import('../../../../src/features/guidelineTracking/routes.js')
const { WebsiteError } = await import('../../../../src/features/guidelineTracking/webDocument.js')

const G = '11111111-1111-4111-8111-111111111111'
const SITE = 'https://regulator.test'
const PAGE = `${SITE}/codes`
const V2_URL = `${SITE}/code-2.pdf`
const V3_URL = `${SITE}/code-3.pdf`
const base = `/api/guidelines/${G}`
const RULES = ['1.1 Services must verify the age of each user before they join.', '1.2 Services must explain their rules to children in plain language.', '1.3 Services must answer each report of harm within two days.']
const pdf = (...lines: string[]) => buildPdf([textPage(lines)])
const bearer = (role: 'admin' | 'head_auditor' | 'auditor') => `Bearer ${signToken({ userId: `${role}-1`, userName: role, role })}`

let app: express.Express
let files: Map<string, Buffer>
const get = (role: Parameters<typeof bearer>[0]) => request(app).get(`${base}/found-pdfs`).set('Authorization', bearer(role))
const decide = (id: string, what: string, body: object = {}, role: Parameters<typeof bearer>[0] = 'admin') =>
  request(app).post(`${base}/found-pdfs/${id}/${what}`).set('Authorization', bearer(role)).send(body)
const theRow = async () => (await get('admin')).body.foundPdfs[0]

beforeEach(async () => {
  const memory = createMemoryTracking({ [G]: 'Code' })
  files = new Map([[V2_URL, pdf(...RULES)]])
  const web = {
    open: async (url: string) => {
      const documents = [...files.keys()].map((address) => ({ url: address, label: address === V2_URL ? 'Code version 2' : 'Code version 3' }))
      if (url === PAGE) return { kind: 'page' as const, url, title: 'Codes', documents, links: [] }
      const bytes = files.get(url)
      if (!bytes) throw new WebsiteError('The website answered with an error (HTTP 404).')
      return { kind: 'pdf' as const, url, bytes }
    },
    printPage: async () => { throw new Error('not used') },
  }
  app = express()
  app.use(express.json())
  app.use('/api', createTrackingRouter(createTracker({ repo: memory.repo, files: memory.files, web })))
  const admin = bearer('admin')
  expect((await request(app).put(`${base}/tracking`).set('Authorization', admin).send({ url: PAGE, mode: 'link', documentUrl: V2_URL, frequency: 'weekly' })).status).toBe(200)
  files.set(V3_URL, pdf(...RULES, '1.4 Services must publish a report about safety every year.'))
  expect((await request(app).post(`${base}/tracking/check`).set('Authorization', admin)).status).toBe(200)
})

describe('the found PDFs over HTTP', () => {
  it('are listed for admins and head auditors, without what only the server needs', async () => {
    const res = await get('head_auditor')
    expect(res.status).toBe(200)
    expect(res.body.foundPdfs).toEqual([expect.objectContaining({ url: V3_URL, label: 'Code version 3', flag: 'likely', status: 'waiting' })])
    expect(res.body.foundPdfs[0]).not.toHaveProperty('textHash')
    expect((await get('auditor')).status).toBe(403)
    const overview = await request(app).get('/api/guideline-tracking').set('Authorization', bearer('head_auditor'))
    expect(overview.body).toEqual([expect.objectContaining({ guidelineId: G, waitingPdfs: 1 })])
  })

  it('saves one as the new version and follows it', async () => {
    const res = await decide((await theRow()).id, 'use', { as: 'newest' })
    expect(res.status).toBe(200)
    expect(res.body.foundPdfs[0].status).toBe('used')
    expect(res.body.state.source.documentUrl).toBe(V3_URL)
    expect(res.body.state.versions.map((v: { versionNo: number }) => v.versionNo)).toEqual([2, 1])
    expect(res.body.state.versions[0]).not.toHaveProperty('storagePath')
  })

  it('saves one as an earlier version', async () => {
    const res = await decide((await theRow()).id, 'use', { as: 'oldest' })
    expect(res.body.state.versions.at(-1).sourceUrl).toBe(V3_URL)
    expect(res.body.state.source.documentUrl).toBe(V2_URL)
  })

  it('needs to know which of the two', async () => {
    const res = await decide((await theRow()).id, 'use', { as: 'latest' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Choose whether it is the new version or an earlier one.')
  })

  it('turns one down, and takes that back', async () => {
    const { id } = await theRow()
    expect((await decide(id, 'dismiss')).body.foundPdfs[0].status).toBe('dismissed')
    expect((await decide(id, 'back')).body.foundPdfs[0].status).toBe('waiting')
  })

  it('does not turn down or bring back a saved version', async () => {
    const { id } = await theRow()
    await decide(id, 'use', { as: 'newest' })
    expect((await decide(id, 'dismiss')).status).toBe(409)
    expect((await decide(id, 'back')).status).toBe(409)
  })

  it('saves nothing when the PDF is gone from the website', async () => {
    const { id } = await theRow()
    files.delete(V3_URL)
    const res = await decide(id, 'use', { as: 'newest' })
    expect(res.status).toBe(422)
    expect(res.body.error).toMatch(/404/)
    expect((await theRow()).status).toBe('waiting')
  })

  it('leaves every decision to admins', async () => {
    const { id } = await theRow()
    for (const what of ['use', 'dismiss', 'back']) expect((await decide(id, what, { as: 'newest' }, 'head_auditor')).status).toBe(403)
    expect((await theRow()).status).toBe('waiting')
  })

  it('says when an entry or a guideline does not exist', async () => {
    const res = await decide('nope', 'dismiss')
    expect(res.status).toBe(404)
    expect(res.body.error).toMatch(/does not exist/)
    expect((await request(app).get('/api/guidelines/22222222-2222-4222-8222-222222222222/found-pdfs').set('Authorization', bearer('admin'))).status).toBe(404)
  })
})
