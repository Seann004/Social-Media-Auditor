import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => { process.env.JWT_SECRET = 'test-secret-that-is-long-enough-123456' })
const { signToken } = await import('../../../../src/middleware/auth.js')
const { createLinkRouter } = await import('../../../../src/features/guidelineTracking/linkRoutes.js')
const { TrackingError } = await import('../../../../src/features/guidelineTracking/trackingError.js')

const FROM = '11111111-1111-4111-8111-111111111111'
const INTO = '22222222-2222-4222-8222-222222222222'
const bearer = (role: 'admin' | 'head_auditor') => `Bearer ${signToken({ userId: `${role}-1`, userName: role, role })}`

const link = { candidates: vi.fn(), link: vi.fn() }
let app: express.Express

beforeEach(() => {
  vi.clearAllMocks()
  link.candidates.mockResolvedValue({ blocked: null, candidates: [{ guidelineId: INTO, guidelineName: 'Dark patterns', questionCount: 158, samePdfs: [1] }] })
  link.link.mockResolvedValue(undefined)
  app = express()
  app.use(express.json())
  app.use('/api', createLinkRouter(link))
})

const candidates = (auth?: string) => {
  const req = request(app).get(`/api/guidelines/${FROM}/tracking/link-candidates`)
  return auth ? req.set('Authorization', auth) : req
}
const post = (body: object, auth = bearer('admin')) => request(app).post(`/api/guidelines/${FROM}/tracking/link`).set('Authorization', auth).send(body)

describe('linking over HTTP', () => {
  it('gives admins the choices', async () => {
    const res = await candidates(bearer('admin'))
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ blocked: null, candidates: [{ guidelineId: INTO, guidelineName: 'Dark patterns', questionCount: 158, samePdfs: [1] }] })
    expect(link.candidates).toHaveBeenCalledWith(FROM)
  })

  it('refuses head auditors and people who are not signed in', async () => {
    expect((await candidates(bearer('head_auditor'))).status).toBe(403)
    expect((await candidates()).status).toBe(401)
    expect((await post({ into: INTO }, bearer('head_auditor'))).status).toBe(403)
    expect(link.link).not.toHaveBeenCalled()
  })

  it('links and names the guideline that now holds everything', async () => {
    const res = await post({ into: INTO })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ guidelineId: INTO })
    expect(link.link).toHaveBeenCalledWith(FROM, INTO)
  })

  it.each([[{}], [{ into: 'not-an-id' }]])('asks for a chosen guideline: %j', async (body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Choose the library checklist to link to.')
    expect(link.link).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'The chosen guideline is not in the library. Reload the page.'],
    [409, 'This guideline has a checklist version or an unsaved draft. Discard the draft first.'],
  ] as const)('answers a refusal with %i and its message', async (status, message) => {
    link.link.mockRejectedValueOnce(new TrackingError(status, message))
    const res = await post({ into: INTO })
    expect(res.status).toBe(status)
    expect(res.body).toEqual({ error: message })
  })
})
