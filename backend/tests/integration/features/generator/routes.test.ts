import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetTables } from '../../../helpers/fakeSupabase.js'
import { coreWorld, U } from '../../../fixtures/coreWorld.js'
import { loadCoreServer, quietConsole } from '../../../helpers/coreServer.js'

vi.mock('dotenv/config', () => ({}))
vi.mock('dotenv', () => ({ default: { config: () => ({}) }, config: () => ({}) }))
vi.mock('../../../../src/config/supabase.js', async () => ({ supabase: (await import('../../../helpers/fakeSupabase.js')).supabase }))

/**
 * The "Full document" routes: who may call them, what they refuse before any job starts, and that the real
 * server mounts them. A fake job store stands in for Claude, so nothing is sent anywhere.
 */
const core = await loadCoreServer()
const { createGeneratorRouter } = await import('../../../../src/features/generator/routes.js')
type GeneratorJobs = import('../../../../src/features/generator/jobs.js').GeneratorJobs

const as = {
  admin: core.bearer(U.admin, 'admin'),
  head: core.bearer(U.head, 'head_auditor'),
  auditor: core.bearer(U.admin, 'auditor'),
}
const KEY_ENV = { CLAUDE_API_KEY: 'sk-ant-test-key-never-shown-0000' }
const RUNNING = { jobId: 'job-1', status: 'running' as const, startedAt: '2026-12-21T10:00:00.000Z' }

function fakeJobs() {
  return {
    start: vi.fn<GeneratorJobs['start']>(() => ({ jobId: 'job-1', alreadyRunning: false })),
    get: vi.fn<GeneratorJobs['get']>((_userId, jobId) => (jobId === 'job-1' ? RUNNING : null)),
  }
}

function appWith(env: Record<string, string | undefined>, jobs = fakeJobs()) {
  const app = express()
  app.use(express.json({ limit: '20mb' }))
  app.use('/api', createGeneratorRouter({ env, jobs }))
  return { app, jobs }
}

const ROUTES = [
  { method: 'get', path: '/api/generator/whole-document/info' },
  { method: 'post', path: '/api/generator/whole-document' },
  { method: 'get', path: '/api/generator/whole-document/job-1' },
] as const

beforeEach(() => {
  resetTables(coreWorld())
  quietConsole()
})

describe('who may use the routes', () => {
  it('answers 401 without a token and 403 to a head auditor and an auditor', async () => {
    const { app, jobs } = appWith(KEY_ENV)
    for (const route of ROUTES) {
      expect((await request(app)[route.method](route.path).send({ text: 'x' })).status).toBe(401)
      for (const token of [as.head, as.auditor]) {
        const res = await request(app)[route.method](route.path).set('Authorization', token).send({ text: 'Some text here' })
        expect(res.status).toBe(403)
      }
    }
    expect(jobs.start).not.toHaveBeenCalled()
  })
})

describe('the information route', () => {
  it('says Claude is set up, with the model, prices and size limit', async () => {
    const res = await request(appWith(KEY_ENV).app).get('/api/generator/whole-document/info').set('Authorization', as.admin)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ available: true, model: 'claude-sonnet-5-5', inputPerMTok: 2, outputPerMTok: 10, maxChars: 1_500_000 })
  })

  it('says Claude is not set up without a key', async () => {
    const res = await request(appWith({ CLAUDE_API_KEY: '  ' }).app).get('/api/generator/whole-document/info').set('Authorization', as.admin)
    expect(res.body.available).toBe(false)
  })

  it('is mounted in the real server', async () => {
    const res = await request(core.app).get('/api/generator/whole-document/info').set('Authorization', as.admin)
    expect(res.status).toBe(200)
    expect(res.body).toHaveProperty('available')
  })
})

describe('starting a job', () => {
  const start = (app: express.Express, body: unknown) =>
    request(app).post('/api/generator/whole-document').set('Authorization', as.admin).send(body as object)

  it('refuses without a key, before any job starts', async () => {
    const { app, jobs } = appWith({})
    const res = await start(app, { text: 'Article 5. Providers must verify age.' })
    expect(res.status).toBe(503)
    expect(res.body.error).toBe('Claude is not set up on the server.')
    expect(jobs.start).not.toHaveBeenCalled()
  })

  it('refuses no text or blank text, before any job starts', async () => {
    const { app, jobs } = appWith(KEY_ENV)
    expect((await start(app, {})).status).toBe(400)
    expect((await start(app, { text: '   \n ' })).status).toBe(400)
    expect(jobs.start).not.toHaveBeenCalled()
  })

  it('refuses a platform that is not text, before any job starts', async () => {
    const { app, jobs } = appWith(KEY_ENV)
    expect((await start(app, { text: 'Article 5.', platform: 42 })).status).toBe(400)
    expect(jobs.start).not.toHaveBeenCalled()
  })

  it('refuses text over the limit with the size and the limit, before any job starts', async () => {
    const { app, jobs } = appWith(KEY_ENV)
    const res = await start(app, { text: 'a'.repeat(1_500_001) })
    expect(res.status).toBe(413)
    expect(res.body.error).toBe('This document is too long to read in one request (1,500,001 characters, at most 1,500,000).')
    expect(jobs.start).not.toHaveBeenCalled()
  })

  it('starts a job and returns its id with 202', async () => {
    const { app, jobs } = appWith(KEY_ENV)
    const res = await start(app, { text: 'Article 5. Providers must verify age.', platform: 'Gaming' })
    expect(res.status).toBe(202)
    expect(res.body).toEqual({ jobId: 'job-1' })
    expect(jobs.start).toHaveBeenCalledWith(U.admin, { text: 'Article 5. Providers must verify age.', platform: 'Gaming' })
  })

  it('starts without a platform when none is sent', async () => {
    const { app, jobs } = appWith(KEY_ENV)
    expect((await start(app, { text: 'Article 5.' })).status).toBe(202)
    expect(jobs.start).toHaveBeenCalledWith(U.admin, { text: 'Article 5.' })
  })

  it('starts without a platform when a blank one is sent', async () => {
    const { app, jobs } = appWith(KEY_ENV)
    expect((await start(app, { text: 'Article 5.', platform: '   ' })).status).toBe(202)
    expect(jobs.start).toHaveBeenCalledWith(U.admin, { text: 'Article 5.' })
  })

  it('returns the running job with 200 when the admin starts again', async () => {
    const jobs = fakeJobs()
    jobs.start.mockReturnValue({ jobId: 'job-1', alreadyRunning: true })
    const res = await start(appWith(KEY_ENV, jobs).app, { text: 'Article 5. Providers must verify age.' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ jobId: 'job-1', alreadyRunning: true })
  })
})

describe('checking a job', () => {
  it("returns a job's state", async () => {
    const res = await request(appWith(KEY_ENV).app).get('/api/generator/whole-document/job-1').set('Authorization', as.admin)
    expect(res.status).toBe(200)
    expect(res.body).toEqual(RUNNING)
  })

  it("includes the run's current step while it is running", async () => {
    const progress = { step: 'reading' as const, stepStartedAt: '2026-12-21T10:00:05.000Z', partsDone: 2, partsTotal: 4, inParts: true }
    const jobs = fakeJobs()
    jobs.get.mockReturnValue({ ...RUNNING, progress })
    const res = await request(appWith(KEY_ENV, jobs).app).get('/api/generator/whole-document/job-1').set('Authorization', as.admin)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ...RUNNING, progress })
  })

  it('answers 404 for an unknown or lost id', async () => {
    const res = await request(appWith(KEY_ENV).app).get('/api/generator/whole-document/job-gone').set('Authorization', as.admin)
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('This run is no longer on the server. It may have restarted. Start again.')
  })
})
