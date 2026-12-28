import type { SupabaseClient } from '@supabase/supabase-js'
import express from 'express'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { createSessions } from '../../../../src/features/auth/session.js'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { TestAccount } from '../../../../src/features/evidence/appTypes.js'
import type { EvidenceNotices } from '../../../../src/features/evidence/evidenceNotices.js'
import { createEvidenceModule, NOT_CONFIGURED_MESSAGE } from '../../../../src/features/evidence/index.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createMemoryRepoRepository } from '../../../../src/features/evidence/memoryRepoRepository.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import { makeAudit } from '../../../../src/features/evidence/routesTestKit.js'
import type { RunnerDeps } from '../../../../src/features/evidence/runner.js'
import { resetTables, supabase, tables } from '../../../helpers/fakeSupabase.js'

/** The runs the server let go because they were ended elsewhere, those it was asked to stop, and the audits it ended itself. */
const letGo = vi.hoisted(() => ({ runs: [] as string[] }))
const stopped = vi.hoisted(() => ({ runs: [] as string[] }))
type EndCall = [run: { id: string }, deps: RunnerDeps, stop: string]
const ended = vi.hoisted(() => ({ calls: [] as unknown[] }))
vi.mock('../../../../src/features/evidence/runner.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/features/evidence/runner.js')>()),
  abandonRun: (runId: string) => void letGo.runs.push(runId),
  stopRun: (runId: string) => void stopped.runs.push(runId),
  endAuditNow: async (...call: EndCall) => {
    ended.calls.push(call)
    await call[1].repo.updateRun(call[0].id, { status: 'partial' })
  },
}))

const SECRET_KEY = Buffer.alloc(32, 5)
const CONFIGURED = {
  JWT_SECRET: 'a-test-secret-that-is-at-least-32-chars-long',
  SUPABASE_SERVICE_ROLE_KEY: 'k',
  GROQ_API_KEY: 'gsk_x',
  EVIDENCE_SECRET_KEY: SECRET_KEY.toString('base64'),
  EVIDENCE_WHOLE_AUDIT: 'on',
}
/** App checks need Claude. */
const WITH_CLAUDE = { ...CONFIGURED, CLAUDE_API_KEY: 'sk-ant-test' }
const KEY_MISSING_LINE = '[evidence] EVIDENCE_SECRET_KEY is not set: test accounts and app runs are unavailable.'
const admin = () => ({}) as SupabaseClient

let errors: MockInstance
beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

function moduleWith(repo = createMemoryRepository(), env: Record<string, string | undefined> = CONFIGURED) {
  return createEvidenceModule(env, { admin, repo, screenshots: repo, audit: makeAudit(), appRepo: createMemoryAppRepository() })
}

describe('createEvidenceModule', () => {
  it('logs one startup error and returns one router when SUPABASE_SERVICE_ROLE_KEY is missing', () => {
    const m = createEvidenceModule({ JWT_SECRET: CONFIGURED.JWT_SECRET }, { admin })
    expect(m.routers).toHaveLength(1)
    expect(errors).toHaveBeenCalledTimes(1)
    expect(String(errors.mock.calls[0][0])).toContain(NOT_CONFIGURED_MESSAGE)
  })

  it.each([
    ['missing', { SUPABASE_SERVICE_ROLE_KEY: 'k' }],
    ['empty', { SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: '' }],
    ['short', { SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'short' }],
    ['31 characters', { SUPABASE_SERVICE_ROLE_KEY: 'k', JWT_SECRET: 'x'.repeat(31) }],
    ['missing, with no service key either', {}],
  ])('turns evidence off without throwing, naming JWT_SECRET, when JWT_SECRET is %s', (_name, env) => {
    let m: ReturnType<typeof createEvidenceModule> | null = null
    expect(() => {
      m = createEvidenceModule(env, { admin })
    }).not.toThrow()
    expect(m!.routers).toHaveLength(1)
    const lines = errors.mock.calls.map((c) => String(c[0]))
    expect(lines.some((l) => l.includes('JWT_SECRET'))).toBe(true)
    expect(lines.some((l) => l.includes(NOT_CONFIGURED_MESSAGE))).toBe(true)
  })

  it('a short JWT_SECRET leaves the evidence routes answering 503, and never mounts a login route', async () => {
    const m = createEvidenceModule({ ...CONFIGURED, JWT_SECRET: 'short' }, { admin })
    const app = express()
    app.use('/api', ...m.routers)
    const res = await request(app).get('/api/projects/p-1/ai-suggestions')
    expect(res.status).toBe(503)
    expect(res.body.error).toBe(NOT_CONFIGURED_MESSAGE)
    expect((await request(app).post('/api/auth/login').send({})).status).toBe(404)
  })

  it.each([
    ['post', 'test-accounts/a-1/sign-in'],
    ['post', 'test-accounts/a-1/check'],
    ['get', 'sign-in-windows/w-1/picture'],
    ['post', 'sign-in-windows/w-1/click'],
    ['post', 'sign-in-windows/w-1/keys'],
    ['post', 'sign-in-windows/w-1/drag'],
    ['post', 'sign-in-windows/w-1/done'],
    ['delete', 'sign-in-windows/w-1'],
    ['post', 'audits'],
    ['post', 'audits/r-1/stop'],
    ['get', 'audit-offer'],
  ] as const)('answers 503 on %s %s too when the server is not set up', async (method, path) => {
    const app = express()
    app.use('/api', ...createEvidenceModule({ ...CONFIGURED, JWT_SECRET: 'short' }, { admin }).routers)
    const res = await request(app)[method](`/api/projects/p-1/${path}`)
    expect(res.status).toBe(503)
    expect(res.body.error).toBe(NOT_CONFIGURED_MESSAGE)
  })

  it('answers 503 on the price of an audit for a new project too', async () => {
    const app = express()
    app.use('/api', ...createEvidenceModule({ ...CONFIGURED, JWT_SECRET: 'short' }, { admin }).routers)
    const res = await request(app).get('/api/evidence/audit-offer?platform=Example&items=3')
    expect([res.status, res.body.error]).toEqual([503, NOT_CONFIGURED_MESSAGE])
  })

  it('is off when the service client cannot be built', () => {
    const m = createEvidenceModule(CONFIGURED, { admin: () => null })
    expect(m.routers).toHaveLength(1)
    expect(errors).toHaveBeenCalledTimes(1)
  })

  it('the unconfigured module starts, stops and cleans up without doing anything', async () => {
    const m = createEvidenceModule({}, { admin })
    await expect(m.start()).resolves.toBeUndefined()
    expect(() => m.stop()).not.toThrow()
    await expect(m.removeProjectScreenshots('p-1')).resolves.toBeUndefined()
  })

  it('returns the evidence, app, audit, repo and item kinds routers when configured, and no login router', async () => {
    const m = moduleWith()
    expect(m.routers).toHaveLength(5) // evidence, app, repo and item kinds
    const app = express()
    app.use('/api', ...m.routers)
    expect((await request(app).post('/api/auth/login').send({})).status).toBe(404)
    expect(errors).not.toHaveBeenCalled()
  })

  it('warns once, and still starts, without a Groq key', () => {
    const m = moduleWith(undefined, { ...CONFIGURED, GROQ_API_KEY: undefined })
    expect(m.routers).toHaveLength(5) // evidence, app, repo and item kinds
    expect(errors).toHaveBeenCalledTimes(1)
    expect(String(errors.mock.calls[0][0])).toContain('GROQ_API_KEY')
  })

  it('logs one startup line, and still starts, without EVIDENCE_SECRET_KEY', () => {
    const m = moduleWith(undefined, { ...CONFIGURED, EVIDENCE_SECRET_KEY: undefined })
    expect(m.routers).toHaveLength(5) // evidence, app, repo and item kinds
    expect(errors).toHaveBeenCalledTimes(1)
    expect(errors.mock.calls[0]).toEqual([KEY_MISSING_LINE])
  })

  it.each(['not base64!', Buffer.alloc(16, 1).toString('base64')])('a malformed EVIDENCE_SECRET_KEY throws at module creation (%j)', (key) => {
    expect(() => moduleWith(undefined, { ...CONFIGURED, EVIDENCE_SECRET_KEY: key })).toThrow(/EVIDENCE_SECRET_KEY must be 32 random bytes/)
    // A mistake to fix whatever else is missing, and the error names no key.
    expect(() => createEvidenceModule({ EVIDENCE_SECRET_KEY: key }, { admin })).toThrow(/EVIDENCE_SECRET_KEY/)
    let thrown: unknown = null
    try {
      moduleWith(undefined, { ...CONFIGURED, EVIDENCE_SECRET_KEY: key })
    } catch (err) {
      thrown = err
    }
    expect(String(thrown)).not.toContain(key)
  })

  describe('starting the server', () => {
    const LIVE = { ...CONFIGURED, RAILWAY_SERVICE_ID: 'svc-1' }
    const HERE = 'railway:svc-1'
    afterEach(() => vi.useRealTimers())

    /** A run under way whose server was last heard from `silentFor` ms ago. */
    async function aRun(repo: ReturnType<typeof createMemoryRepository>, server: string | null, silentFor: number, kind: 'check' | 'audit' = 'check') {
      const at = new Date(Date.now() - silentFor).toISOString()
      const run = await repo.createRun({ projectId: 'p-1', startedBy: null, scope: 'all', server, kind })
      return repo.updateRun(run.id, { status: 'capturing', startedAt: at, lastSeenAt: at })
    }

    it('fails no run at once: not its own, not one of another server, and not one from before', async () => {
      vi.useFakeTimers()
      const repo = createMemoryRepository()
      const before = [await aRun(repo, HERE, 3_600_000), await aRun(repo, 'local:a-computer', 3_600_000), await aRun(repo, null, 3_600_000)]
      const m = moduleWith(repo, LIVE)
      await m.start()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(await Promise.all(before.map((r) => repo.getRun(r.id)))).toEqual(before)
      m.stop()
    })

    it('ends a check that this server was running before it restarted, a minute later, and nobody else\'s', async () => {
      vi.useFakeTimers()
      const repo = createMemoryRepository()
      const [own, other] = [await aRun(repo, HERE, 120_000), await aRun(repo, 'local:a-computer', 120_000)]
      const m = moduleWith(repo, LIVE)
      await m.start()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await repo.getRun(own.id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/^The server restarted/) })
      expect(await repo.getRun(other.id)).toEqual(other)
      m.stop()
    })

    it('gives an audit back to the queue, once, and keeps it alive while it runs', async () => {
      vi.useFakeTimers()
      const repo = createMemoryRepository()
      const audit = await aRun(repo, HERE, 600_000, 'audit')
      let finish!: () => void
      const runJob = vi.fn(() => new Promise<void>((resolve) => void (finish = resolve)))
      const m = createEvidenceModule(LIVE, { admin, repo, screenshots: repo, audit: makeAudit(), appRepo: createMemoryAppRepository(), runJob })
      await m.start()
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(runJob.mock.calls.map((c) => (c as unknown[])[0])).toEqual([audit.id])
      expect(Date.now() - Date.parse((await repo.getRun(audit.id))?.lastSeenAt ?? '')).toBeLessThanOrEqual(30_000)
      finish()
      m.stop()
    })

    it('lets go of a run that was ended elsewhere', async () => {
      vi.useFakeTimers()
      const repo = createMemoryRepository()
      const audit = await aRun(repo, HERE, 600_000, 'audit')
      const m = createEvidenceModule(LIVE, { admin, repo, screenshots: repo, audit: makeAudit(), appRepo: createMemoryAppRepository(), runJob: () => new Promise(() => undefined) })
      await m.start()
      await vi.advanceTimersByTimeAsync(60_000)
      await repo.updateRun(audit.id, { status: 'failed' })
      expect(letGo.runs).toEqual([])
      await vi.advanceTimersByTimeAsync(30_000)
      expect(letGo.runs).toEqual([audit.id])
      m.stop()
    })

    it('stops a run that it works on when somebody asked for that, on whichever server', async () => {
      vi.useFakeTimers()
      const repo = createMemoryRepository()
      const audit = await aRun(repo, HERE, 600_000, 'audit')
      const m = createEvidenceModule(LIVE, { admin, repo, screenshots: repo, audit: makeAudit(), appRepo: createMemoryAppRepository(), runJob: () => new Promise(() => undefined) })
      await m.start()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(stopped.runs).toEqual([])
      await repo.updateRun(audit.id, { stopRequestedAt: new Date().toISOString() })
      await vi.advanceTimersByTimeAsync(30_000)
      expect(stopped.runs).toEqual([audit.id])
      m.stop()
    })

    it('logs and does not throw when the database is down, and stop leaves no timer', async () => {
      vi.useFakeTimers()
      const repo = createMemoryRepository()
      vi.spyOn(repo, 'listSilentRuns').mockRejectedValue(new Error('connect ETIMEDOUT'))
      const m = moduleWith(repo, LIVE)
      // The routers count requests with timers of their own.
      const withoutStart = vi.getTimerCount()
      await expect(m.start()).resolves.toBeUndefined()
      expect(vi.getTimerCount()).toBe(withoutStart + 2)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(errors.mock.calls.flat().join(' ')).toContain('ETIMEDOUT')
      m.stop()
      expect(vi.getTimerCount()).toBe(withoutStart)
    })
  })

  it('removeProjectScreenshots removes the project folder', async () => {
    const repo = createMemoryRepository()
    const remove = vi.spyOn(repo, 'removeProject')
    await moduleWith(repo).removeProjectScreenshots('p-1')
    expect(remove).toHaveBeenCalledWith('p-1')
  })

  it('removeProjectScreenshots logs and does not throw when storage fails', async () => {
    const repo = createMemoryRepository()
    vi.spyOn(repo, 'removeProject').mockRejectedValue(new Error('storage down'))
    await expect(moduleWith(repo).removeProjectScreenshots('p-1')).resolves.toBeUndefined()
    expect(errors).toHaveBeenCalled()
  })

  it.each(['', '../other', 'a/b', 'a'.repeat(65)])('removeProjectScreenshots refuses the odd id %j', async (id) => {
    const repo = createMemoryRepository()
    const remove = vi.spyOn(repo, 'removeProject')
    await moduleWith(repo).removeProjectScreenshots(id)
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('how the module is wired', () => {
  const sessions = createSessions(CONFIGURED.JWT_SECRET)
  const head = { Authorization: `Bearer ${sessions.sign({ userId: 'u-aud', role: 'auditor' })}` }

  function build(env: Record<string, string | undefined>, runJob = vi.fn(async () => undefined), audit = makeAudit(), client = admin) {
    const repo = createMemoryRepository()
    const appRepo = createMemoryAppRepository()
    const repoRepo = createMemoryRepoRepository()
    const m = createEvidenceModule(env, { admin: client, repo, screenshots: repo, audit, runJob, appRepo, repoRepo })
    const app = express()
    app.use('/api', ...m.routers)
    return { app, repo, appRepo, repoRepo, runJob }
  }

  async function readyForAppRun(appRepo: ReturnType<typeof createMemoryAppRepository>): Promise<void> {
    await appRepo.saveAppSource('p-1', { appUrl: 'https://example.com/', loginDomains: [] }, null)
    await appRepo.addTestAccount({
      id: 'a-1',
      projectId: 'p-1',
      label: 'Teen 15',
      ageGroup: 'under_18',
      age: 15,
      loginName: 'teen',
      handles: [],
      passwordCiphertext: 'x',
      createdBy: null,
    })
  }

  it('starts a run on the queue with the key, the model and a guard built from the allow-list', async () => {
    const env = { ...CONFIGURED, EVIDENCE_GROQ_MODEL: 'my-model', GROQ_MODEL: 'llama-3.1-8b-instant', EVIDENCE_ALLOWED_PRIVATE_HOSTS: ' localhost:8080 , other.test:9 ' }
    const { app, repo, runJob } = build(env)
    await repo.saveSource('p-1', ['https://example.com/'], 'u-aud')
    const res = await request(app).post('/api/projects/p-1/evidence-runs').set(head)
    expect(res.status).toBe(202)
    await vi.waitFor(() => expect(runJob).toHaveBeenCalledTimes(1))
    const [runId, deps] = runJob.mock.calls[0] as unknown as [string, { apiKey: string; model: string; guard: { check(u: string): Promise<{ allowed: boolean }> } }]
    expect(runId).toBe(res.body.run.id)
    expect(deps.apiKey).toBe('gsk_x')
    expect(deps.model).toBe('my-model')
    expect((await deps.guard.check('http://localhost:8080/')).allowed).toBe(true)
    expect((await deps.guard.check('http://localhost:9999/')).allowed).toBe(false)
  })

  it('passes the repo repository to every run as its code wiring', async () => {
    const { app, repo, repoRepo, runJob } = build(CONFIGURED)
    await repo.saveSource('p-1', ['https://example.com/'], 'u-aud')
    await request(app).post('/api/projects/p-1/evidence-runs').set(head)
    await vi.waitFor(() => expect(runJob).toHaveBeenCalledTimes(1))
    const deps = (runJob.mock.calls[0] as unknown as [string, { code: { repoRepo: unknown; fetcher?: unknown } }])[1]
    expect(deps.code.repoRepo).toBe(repoRepo)
    expect(deps.code.fetcher).toBeUndefined()
  })

  it('gives the reassess route the repo repository, so a repo run with nothing unfinished is refused as such', async () => {
    const { app, repo, repoRepo } = build(CONFIGURED)
    const from = await repo.createRun({ projectId: 'p-1', startedBy: 'u-aud', scope: 'all', source: 'repo', checkedItemIds: ['item-1'] })
    await repo.updateRun(from.id, { status: 'completed', finishedAt: new Date().toISOString() })
    await repoRepo.addPieces([{ runId: from.id, itemId: 'item-1', pageId: 'pg', path: 'a.ts', startLine: 1, endLine: 2, commitSha: 'a'.repeat(40), round: 1 }])
    await repo.addSuggestion({ runId: from.id, projectId: 'p-1', itemId: 'item-1', suggestedResult: 'yes', reason: 'r', confidence: 'high', flags: [], passageIdsSent: [], source: 'repo', quotes: [] })
    const res = await request(app).post(`/api/projects/p-1/evidence-runs/${from.id}/reassess`).set(head).send({ scope: 'unfinished' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('Nothing is unfinished.')
  })

  it('defaults the model to openai/gpt-oss-120b when EVIDENCE_GROQ_MODEL is unset, ignoring GROQ_MODEL', async () => {
    const { app, repo, runJob } = build({ ...CONFIGURED, GROQ_MODEL: 'llama-3.1-8b-instant' })
    await repo.saveSource('p-1', ['https://example.com/'], 'u-aud')
    await request(app).post('/api/projects/p-1/evidence-runs').set(head)
    await vi.waitFor(() => expect(runJob).toHaveBeenCalled())
    expect((runJob.mock.calls[0] as unknown as [string, { model: string }])[1].model).toBe('openai/gpt-oss-120b')
  })

  it('every kind of run belongs to the server that was asked to start it, and no answer names that server', async () => {
    const { app, repo, appRepo, repoRepo } = build({ ...WITH_CLAUDE, RAILWAY_SERVICE_ID: 'svc-1' })
    await repo.saveSource('p-1', ['https://example.com/'], 'u-aud')
    await readyForAppRun(appRepo)
    await repoRepo.saveRepoSource('p-1', { repoUrl: 'https://github.com/acme/social', owner: 'acme', name: 'social', branch: null }, null)
    for (const [path, body] of [['evidence-runs', undefined], ['app-runs', { itemIds: ['item-1'] }], ['repo-runs', { itemIds: ['item-1'] }]] as const) {
      const res = await request(app).post(`/api/projects/p-1/${path}`).set(head).send(body)
      expect([path, res.status]).toEqual([path, 202])
      expect((await repo.getRun(res.body.run.id))?.server).toBe('railway:svc-1')
      expect(JSON.stringify(res.body)).not.toContain('svc-1')
      await repo.updateRun(res.body.run.id, { status: 'completed' })
    }
  })

  it('starts an app run with the app repository and the secret key in the runner deps', async () => {
    const { app, appRepo, runJob } = build(WITH_CLAUDE)
    await readyForAppRun(appRepo)
    const res = await request(app).post('/api/projects/p-1/app-runs').set(head).send({ itemIds: ['item-1'] })
    expect(res.status).toBe(202)
    await vi.waitFor(() => expect(runJob).toHaveBeenCalledTimes(1))
    const deps = (runJob.mock.calls[0] as unknown as [string, { app: { appRepo: unknown; secretKey: Buffer | null } }])[1]
    expect(deps.app.appRepo).toBe(appRepo)
    expect(deps.app.secretKey?.equals(SECRET_KEY)).toBe(true)
  })

  it("gives an app run a way to tell the project's head auditor that an account needs reconnecting", async () => {
    resetTables({ User: [{ userId: 'u-head', userName: 'Hana', userEmail: 'hana@example.test' }], Notification: [] })
    const runJob = vi.fn(async () => undefined)
    const { app, appRepo } = build(WITH_CLAUDE, runJob, makeAudit(), () => supabase as unknown as SupabaseClient)
    await readyForAppRun(appRepo)
    await request(app).post('/api/projects/p-1/app-runs').set(head).send({ itemIds: ['item-1'] })
    await vi.waitFor(() => expect(runJob).toHaveBeenCalledTimes(1))
    const deps = (runJob.mock.calls[0] as unknown as [string, { app: { notices: EvidenceNotices } }])[1]
    await deps.app.notices.tellReconnect((await appRepo.getTestAccount('a-1')) as TestAccount, 'The app asks for a code.', '2026-12-27T01:00:00.000Z')
    expect(tables.Notification).toEqual([expect.objectContaining({ userId: 'u-head', kind: 'account_reconnect', title: 'Teen 15 needs reconnecting' })])
  })

  it.each([
    ['evidence-runs', undefined],
    ['app-runs', { itemIds: ['item-1'] }],
    ['repo-runs', { itemIds: ['item-1'] }],
    ['audits', {}],
  ])('ends an audit whose server is gone with the answers it has, when %s meets it', async (path, body) => {
    ended.calls = []
    const { app, repo, appRepo, repoRepo, runJob } = build({ ...WITH_CLAUDE, RAILWAY_SERVICE_ID: 'svc-1' })
    await repo.saveSource('p-1', ['https://example.com/'], 'u-aud')
    await readyForAppRun(appRepo)
    await appRepo.updateTestAccount('a-1', { connection: 'connected' })
    await repoRepo.saveRepoSource('p-1', { repoUrl: 'https://github.com/acme/social', owner: 'acme', name: 'social', branch: null }, null)
    const lost = await repo.createRun({ projectId: 'p-1', startedBy: 'u-aud', scope: 'all', source: 'app', kind: 'audit', server: 'local:switched-off', checkedItemIds: ['item-1'] })
    await repo.updateRun(lost.id, { status: 'assessing', lastSeenAt: new Date(Date.now() - 11 * 60_000).toISOString() })

    expect((await request(app).post(`/api/projects/p-1/${path}`).set(head).send(body)).status).toBe(202)
    expect(ended.calls).toHaveLength(1)
    const [run, deps, stop] = ended.calls[0] as EndCall
    expect([run.id, stop, deps.server, deps.app?.appRepo === appRepo]).toEqual([lost.id, 'lost', 'railway:svc-1', true])
    // A job is given the same, so an audit that this server takes over knows whose it is.
    await vi.waitFor(() => expect(runJob).toHaveBeenCalled())
    expect((runJob.mock.calls[0] as unknown[])[1]).toMatchObject({ server: 'railway:svc-1', queue: deps.queue, model: deps.model })
  })

  it.each([undefined, '', 'off', 'yes'])('starts no audit of the whole checklist when EVIDENCE_WHOLE_AUDIT is %s', async (value) => {
    const { app } = build({ ...WITH_CLAUDE, EVIDENCE_WHOLE_AUDIT: value })
    expect((await request(app).post('/api/projects/p-1/audits').set(head).send({})).status).toBe(409)
    expect((await request(app).get('/api/projects/p-1/audit-offer').set(head)).status).toBe(404)
  })

  it('stops the audit that this server works on, and ends one that nobody works on', async () => {
    stopped.runs = []
    ended.calls = []
    const { app, repo } = build(CONFIGURED)
    const audit = await repo.createRun({ projectId: 'p-1', startedBy: 'u-aud', scope: 'all', source: 'app', kind: 'audit', server: 'local:switched-off', checkedItemIds: ['item-1'] })
    expect((await request(app).post(`/api/projects/p-1/audits/${audit.id}/stop`).set(head).send({})).status).toBe(202)
    expect(stopped.runs).toEqual([audit.id])
    const [run, , stop] = ended.calls[0] as EndCall
    expect([run.id, stop]).toEqual([audit.id, 'stopped'])
  })

  it('a page run and an app run share one lock across the two routers', async () => {
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    let calls = 0
    const base = makeAudit()
    const audit = {
      ...base,
      async getSubmissionStatus(projectId: string) {
        calls += 1
        if (calls === 1) await gate
        return base.getSubmissionStatus(projectId)
      },
    }
    const { app, repo, appRepo } = build(CONFIGURED, vi.fn(async () => undefined), audit)
    await repo.saveSource('p-1', ['https://example.com/'], 'u-aud')
    await readyForAppRun(appRepo)
    const first = request(app).post('/api/projects/p-1/evidence-runs').set(head).then((r) => r)
    await vi.waitFor(() => expect(calls).toBe(1))
    const second = await request(app).post('/api/projects/p-1/app-runs').set(head).send({ itemIds: ['item-1'] })
    expect(second.status).toBe(409)
    open()
    expect((await first).status).toBe(202)
  })

  it('app runs answer 503 without EVIDENCE_SECRET_KEY', async () => {
    const { app, appRepo, runJob } = build({ ...CONFIGURED, EVIDENCE_SECRET_KEY: undefined })
    await readyForAppRun(appRepo)
    const res = await request(app).post('/api/projects/p-1/app-runs').set(head).send({ itemIds: ['item-1'] })
    expect(res.status).toBe(503)
    expect(runJob).not.toHaveBeenCalled()
  })

  it('answers 503 and runs nothing when GROQ_API_KEY is missing', async () => {
    const { app, repo, runJob } = build({ ...CONFIGURED, GROQ_API_KEY: undefined })
    await repo.saveSource('p-1', ['https://example.com/'], 'u-aud')
    const res = await request(app).post('/api/projects/p-1/evidence-runs').set(head)
    expect(res.status).toBe(503)
    expect(runJob).not.toHaveBeenCalled()
  })

  it('answers 503 on the item kinds route when GROQ_API_KEY is missing', async () => {
    const { app } = build({ ...CONFIGURED, GROQ_API_KEY: undefined })
    const res = await request(app).post('/api/projects/p-1/item-kinds').set(head)
    expect(res.status).toBe(503)
    expect(res.body).toEqual({ error: 'AI assessment is not configured on this server: set CLAUDE_API_KEY or GROQ_API_KEY.' })
  })

  it('checks start addresses against the allow-list from the environment, and only that', async () => {
    const body = { startUrls: ['http://localhost:8080/'] }
    const closed = build(CONFIGURED)
    expect((await request(closed.app).post('/api/projects/p-1/evidence-sources').set(head).send(body)).status).toBe(400)
    const open = build({ ...CONFIGURED, EVIDENCE_ALLOWED_PRIVATE_HOSTS: 'localhost:8080' })
    expect((await request(open.app).post('/api/projects/p-1/evidence-sources').set(head).send(body)).status).toBe(200)
  })

  it('accepts a token from the app login: { userId, userName, role } signed with JWT_SECRET', async () => {
    const { app } = build(CONFIGURED)
    const token = jwt.sign({ userId: 'u-aud', userName: 'Ada', role: 'auditor' }, CONFIGURED.JWT_SECRET, { expiresIn: '12h' })
    const res = await request(app).get('/api/projects/p-1/ai-suggestions').set({ Authorization: `Bearer ${token}` })
    expect(res.status).toBe(200)
  })

  it('rejects an app-login-shaped token signed with another secret', async () => {
    const { app } = build(CONFIGURED)
    const token = jwt.sign({ userId: 'u-aud', userName: 'Ada', role: 'auditor' }, 'b'.repeat(48), { expiresIn: '12h' })
    const res = await request(app).get('/api/projects/p-1/ai-suggestions').set({ Authorization: `Bearer ${token}` })
    expect(res.status).toBe(401)
  })
})
