import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { auditStateOf } from '../../../../src/features/evidence/appAuditPlan.js'
import type { TestAccount } from '../../../../src/features/evidence/appTypes.js'
import type { NewRun, RunPatch } from '../../../../src/features/evidence/repository.js'
import { makeWorld, P1, P2, P3, TEST_SERVER, USERS, type World, type WorldOptions } from '../../../../src/features/evidence/routesTestKit.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { finishedSaving, savePages, saveSweep } from '../../../fixtures/savedScreens.js'

/** Starting, stopping and pricing an audit of the whole checklist, over the server's real addresses. Nothing here opens a browser. */
const LOGIN = 'teen.login@example.test'
const APP_URL = 'https://example.com/start'
const CONNECT_FIRST = 'Connect a test account first.'
const DAY_MS = 86_400_000

let world: World
const as = (user: keyof typeof USERS) => world.auth(USERS[user])
const at = (path: string, project = P1): string => `/api/projects/${project}/${path}`
const start = (body: object = {}, project = P1) => request(world.app).post(at('audits', project)).set(as('auditor')).send(body)
const stop = (runId: string, project = P1) => request(world.app).post(at(`audits/${runId}/stop`, project)).set(as('auditor')).send({})
const offer = async (project = P1) => (await request(world.app).get(at('audit-offer', project)).set(as('head'))).body
const offerForNew = (query: string, user: keyof typeof USERS = 'head') => request(world.app).get(`/api/evidence/audit-offer?${query}`).set(as(user))
const queuedKinds = (): Promise<string[]> => Promise.all(world.enqueued.map(async (id) => (await world.repo.getRun(id))?.kind ?? 'gone'))

async function open(options: WorldOptions = {}): Promise<void> {
  world = makeWorld(options)
}

async function account(patch: Partial<TestAccount> = {}, project = P1): Promise<TestAccount> {
  await world.appRepo.saveAppSource(project, { appUrl: APP_URL, loginDomains: [] }, null)
  const { id } = await world.appRepo.addTestAccount({ id: `acc-${project}`, projectId: project, label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: LOGIN, handles: [], untouched: false, passwordCiphertext: 'x', createdBy: null })
  return world.appRepo.updateTestAccount(id, { connection: 'connected', connectionCheckedAt: '2026-12-26T08:00:00.000Z', ...patch })
}

async function screens(who: TestAccount, project = P1): Promise<void> {
  const run = await finishedSaving(world, { app: { appUrl: APP_URL }, who: [who], project })
  await savePages(world, run.id, who, [{ at: '/settings/privacy' }])
  await saveSweep(world, run.id, who, ['Privacy'])
}

async function anAudit(patch: RunPatch = {}, over: Partial<NewRun> = {}): Promise<EvidenceRun> {
  const run = await world.repo.createRun({ projectId: P1, startedBy: USERS.head.userId, scope: 'all', source: 'app', kind: 'audit', server: TEST_SERVER, checkedItemIds: ['item-1', 'item-2'], ...over })
  return world.repo.updateRun(run.id, patch)
}

beforeEach(() => open())
afterEach(() => vi.restoreAllMocks())

describe('starting an audit', () => {
  it('covers the whole checklist, belongs to this server, and moves a draft project to "in progress"', async () => {
    await screens(await account())
    const res = await start()
    expect(res.status).toBe(202)
    expect(res.body.run).toMatchObject({ kind: 'audit', source: 'app', status: 'queued', checkedItemIds: ['item-1', 'item-2'], audit: { answered: 0, filled: 0, waiting: 0, continuesAt: null, stopping: false } })
    expect(await world.repo.getRun(res.body.run.id)).toMatchObject({ server: TEST_SERVER, startedBy: USERS.auditor.userId })
    expect(await queuedKinds()).toEqual(['audit'])
    expect(world.audit.activated).toEqual([P1])
  })

  it('goes on when the project could not be moved', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await screens(await account())
    world.audit.activateProject = () => Promise.reject(new Error('store down'))
    expect((await start()).status).toBe(202)
    expect(log.mock.calls.flat().join(' ')).toContain('store down')
  })

  it('saves the screens first when there are none', async () => {
    await account()
    expect((await start()).status).toBe(202)
    expect(await queuedKinds()).toEqual(['collect', 'audit'])
  })

  it('saves them again when they are older than 7 days', async () => {
    const who = await account()
    const now = Date.now
    vi.spyOn(Date, 'now').mockImplementation(() => now() - 8 * DAY_MS)
    vi.useFakeTimers({ toFake: ['Date'], now: now() - 8 * DAY_MS })
    await screens(who)
    vi.useRealTimers()
    vi.restoreAllMocks()
    expect((await start()).status).toBe(202)
    expect(await queuedKinds()).toEqual(['collect', 'audit'])
  })

  it('works from saved screens alone, and saves none, when no account is connected any more', async () => {
    await screens(await account({ connection: 'needs_reconnect' }))
    expect((await offer()).ready).toBe(true)
    expect((await start()).status).toBe(202)
    expect(await queuedKinds()).toEqual(['audit'])
  })

  it("uses the accounts of the head auditor's other project, and keeps using them", async () => {
    await account()
    const res = await request(world.app).post(at('audits', P3)).set(as('head')).send({})
    expect(res.status).toBe(202)
    expect((await world.appRepo.getAppSource(P3))?.sharedFromProjectId).toBe(P1)
    expect(JSON.stringify(res.body)).not.toContain(LOGIN)
  })

  it.each([
    ['nobody is connected', 400, CONNECT_FIRST, async (): Promise<void> => void (await account({ connection: 'not_connected' }))],
    ['there is no app at all', 400, CONNECT_FIRST, async (): Promise<void> => undefined],
    ['the audit was submitted', 409, 'The audit has been submitted, so its answers can no longer change.', async () => {
      await account()
      world.audit.submission.set(P1, 'pending_review')
    }],
    ['the project has used its runs', 429, 'This project has used its 10 runs for today. Try again tomorrow.', async () => {
      await account()
      for (let i = 0; i < 10; i += 1) await anAudit({ status: 'failed' })
    }],
    ['the checklist is empty', 409, "This project's checklist has no items.", async () => {
      await account()
      world.audit.listChecklistItems = async () => []
    }],
  ] as const)('is refused, and queues nothing, when %s', async (_when, status, error, given) => {
    await given()
    expect(await offer()).toMatchObject({ ready: false, reason: error })
    const res = await start()
    expect([res.status, res.body.error]).toEqual([status, error])
    expect(world.enqueued).toEqual([])
    expect(world.audit.activated).toEqual([])
  })

  it('is refused, and queues nothing, during another run', async () => {
    await account()
    await anAudit({ status: 'assessing', lastSeenAt: new Date().toISOString() })
    const res = await start()
    expect([res.status, res.body.error]).toEqual([409, 'A run is already in progress for this project.'])
    expect(world.enqueued).toEqual([])
  })

  it('is refused while something else starts on the project', async () => {
    await account()
    const [first, second] = await Promise.all([start(), start()])
    expect([first.status, second.status].sort()).toEqual([202, 409])
    expect(await queuedKinds()).toEqual(['collect', 'audit'])
  })

  it('is refused while something starts on the project whose accounts it uses', async () => {
    await account()
    const real = world.audit.listChecklistItems.bind(world.audit)
    let borrower: request.Response | null = null
    world.audit.listChecklistItems = async (id) => {
      if (id === P1) borrower ??= await request(world.app).post(at('audits', P3)).set(as('head')).send({})
      return real(id)
    }
    expect((await start()).status).toBe(202)
    expect(borrower).toMatchObject({ status: 409, body: { error: 'Something else is starting on this project. Try again in a moment.' } })
  })

  it('can be started right after a refusal', async () => {
    expect((await start()).status).toBe(400)
    await account()
    expect((await start()).status).toBe(202)
  })

  it('is refused for somebody of another project, and with a scope nobody knows', async () => {
    await account()
    expect((await request(world.app).post(at('audits')).set(as('auditorP2')).send({})).status).toBe(403)
    expect((await start({ scope: 'some' })).status).toBe(400)
    expect(world.enqueued).toEqual([])
  })
})

describe('auditing the rest', () => {
  it("covers exactly what the last audit didn't check and is still on the checklist, also after a check of picked items", async () => {
    await screens(await account())
    await anAudit({ status: 'completed' })
    await anAudit({ status: 'partial', uncheckedItemIds: ['item-2', 'item-gone'] })
    await world.repo.updateRun((await world.repo.createRun({ projectId: P1, startedBy: null, scope: 'all', source: 'app', checkedItemIds: ['item-1'] })).id, { status: 'completed' })
    expect(await offer()).toMatchObject({ items: 2, unfinished: 1 })
    const res = await start({ scope: 'unfinished' })
    expect(res.status).toBe(202)
    expect(res.body.run.checkedItemIds).toEqual(['item-2'])
  })

  it.each([
    ['there was no audit yet', async () => undefined],
    ['the last one checked everything', async () => {
      await anAudit({ status: 'partial', uncheckedItemIds: ['item-1'] })
      await anAudit({ status: 'completed' })
    }],
  ])('is refused when %s', async (_when, given) => {
    await account()
    await given()
    expect((await offer()).unfinished).toBe(0)
    const res = await start({ scope: 'unfinished' })
    expect([res.status, res.body.error]).toEqual([409, 'Nothing is left to audit.'])
    expect(world.enqueued).toEqual([])
  })
})

describe('stopping an audit', () => {
  const now = (): string => new Date().toISOString()
  const ago = (ms: number): string => new Date(Date.now() - ms).toISOString()

  it('stops at once one that this server is working on', async () => {
    const run = await anAudit({ status: 'assessing', lastSeenAt: now() })
    world.working.add(run.id)
    expect((await stop(run.id)).status).toBe(202)
    expect(world.stopped).toEqual([run.id])
    expect(world.ended).toEqual([])
    expect(await world.repo.getRun(run.id)).toMatchObject({ stopRequestedBy: USERS.auditor.userId, status: 'assessing' })
    const latest = await request(world.app).get(at('evidence-runs/latest')).set(as('auditor'))
    expect(latest.body.run.audit.stopping).toBe(true)
  })

  it('leaves one that another server is working on to that server, which hears of it', async () => {
    const run = await anAudit({ status: 'assessing', lastSeenAt: ago(20_000) }, { server: 'railway:other' })
    expect((await stop(run.id)).status).toBe(202)
    expect(world.ended).toEqual([])
    expect((await world.repo.getRun(run.id))?.stopRequestedAt).not.toBeNull()
  })

  it.each([
    ['waits its turn', (): RunPatch => ({ status: 'queued', lastSeenAt: now() }), TEST_SERVER],
    ['waits for the next day', (): RunPatch => ({ status: 'queued', lastSeenAt: ago(3_600_000), resumeAfter: new Date(Date.now() + DAY_MS / 2).toISOString() }), 'railway:other'],
    ['was lost with its server', (): RunPatch => ({ status: 'assessing', lastSeenAt: ago(130_000) }), 'local:switched-off'],
  ])('ends one here that %s', async (_what, patch, server) => {
    const run = await anAudit(patch(), { server })
    expect((await stop(run.id)).status).toBe(202)
    expect(world.ended).toEqual([[run.id, 'stopped']])
  })

  it('knows no audit that has ended, is another project\'s, or is a check of picked items', async () => {
    const done = await anAudit({ status: 'completed' })
    expect([(await stop(done.id)).status, (await stop(done.id)).body.error]).toEqual([409, 'This audit has already ended.'])
    const other = await anAudit({ status: 'assessing' }, { projectId: P2 })
    const check = await anAudit({ status: 'assessing' }, { kind: 'check' })
    for (const id of [other.id, check.id, 'nothing']) expect((await stop(id)).status).toBe(404)
    for (const id of [done.id, other.id, check.id]) expect((await world.repo.getRun(id))?.stopRequestedAt).toBeNull()
  })
})

describe('what an audit would cost', () => {
  it('is offered with its price and limit', async () => {
    await screens(await account())
    expect(await offer()).toEqual({ ready: true, reason: null, items: 2, unfinished: 0, estimate: { low: 0, high: 1 }, limitUsd: 15, from: null })
  })

  it.each([
    ['AI', { aiConfigured: false }, 'AI assessment is not configured on this server: set CLAUDE_API_KEY or GROQ_API_KEY.'],
    ['its secret key', { secretKey: null }, 'EVIDENCE_SECRET_KEY'],
    ['a Claude key, with the free AI only', { autoDeps: { provider: 'groq' } }, 'App checks need Claude. Add a Claude key first.'],
  ] as [string, WorldOptions, string][])('says so on a server without %s, and starts nothing', async (_what, options, words) => {
    await open(options)
    await account()
    expect((await offer()).ready).toBe(false)
    expect((await offer()).reason).toContain(words)
    const res = await start()
    expect(res.status).toBe(503)
    expect(res.body.error).toContain(words)
    expect(world.enqueued).toEqual([])
  })
})

describe('the offer for a project that does not exist yet', () => {
  it('names the project the app is connected from, and the price', async () => {
    await account()
    const res = await offerForNew('platform=example&items=122')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ready: true, reason: null, items: 122, unfinished: 0, estimate: { low: 5, high: 13 }, limitUsd: 15, from: 'Audit one' })
    expect(JSON.stringify(res.body)).not.toContain(LOGIN)
  })

  it('is none for another app, for an account that was never connected, and without items', async () => {
    await account({ connection: 'not_connected' })
    expect((await offerForNew('platform=Example&items=10')).body).toMatchObject({ ready: false, reason: CONNECT_FIRST, from: null })
    await world.appRepo.updateTestAccount(`acc-${P1}`, { connection: 'connected' })
    expect((await offerForNew('platform=Elsewhere&items=10')).body).toMatchObject({ ready: false, from: null })
    expect((await offerForNew('platform=Example&items=0')).body).toMatchObject({ ready: false, from: 'Audit one' })
  })

  it("never shows another head auditor's app", async () => {
    await account({}, P2)
    expect((await offerForNew('platform=Example&items=10')).body).toMatchObject({ ready: false, from: null })
    expect((await offerForNew('platform=Example&items=10', 'headP2')).body).toMatchObject({ ready: true, from: 'Audit two' })
  })

  it('is for head auditors only, and needs a platform and a number of items', async () => {
    await account()
    expect((await offerForNew('platform=Example&items=10', 'auditor')).status).toBe(403)
    for (const query of ['items=10', 'platform=Example', 'platform=Example&items=-1', 'platform=Example&items=ten', `platform=${'x'.repeat(300)}&items=1`]) {
      expect((await offerForNew(query)).status).toBe(400)
    }
  })
})

describe('an audit on the page', () => {
  const answer = (runId: string, itemId: string, reason: string, pageId: string | null = null) =>
    world.repo.addSuggestion({
      runId, projectId: P1, itemId, suggestedResult: 'yes', reason, confidence: 'high', flags: [], passageIdsSent: [], source: 'app',
      quotes: pageId === null ? [] : [{ passageId: null, pageId, quoteText: 'Seen', verified: true, highlightScreenshotPath: null }],
    })
  const get = async (path: string) => (await request(world.app).get(path).set(as('auditor'))).body

  it('shows its answers at once, over the last results', async () => {
    const before = await world.repo.createRun({ projectId: P1, startedBy: null, scope: 'all', source: 'app', checkedItemIds: ['item-1', 'item-2'] })
    await answer(before.id, 'item-1', 'Old one.')
    await answer(before.id, 'item-2', 'Old two.')
    await world.repo.updateRun(before.id, { status: 'completed' })
    const running = await anAudit({ status: 'assessing', lastSeenAt: new Date().toISOString() })
    await answer(running.id, 'item-1', 'New one.')
    const body = await get(at('ai-suggestions'))
    expect(body.run.id).toBe(before.id)
    expect(body.suggestions.map((s: { itemId: string; reason: string }) => [s.itemId, s.reason]).sort()).toEqual([['item-1', 'New one.'], ['item-2', 'Old two.']])
  })

  it('shows them too when there were no results before', async () => {
    const running = await anAudit({ status: 'assessing', lastSeenAt: new Date().toISOString() })
    await answer(running.id, 'item-1', 'New one.')
    const body = await get(at('ai-suggestions'))
    expect(body.run.id).toBe(running.id)
    expect(body.suggestions).toHaveLength(1)
  })

  it('shows no answers of a check of picked items before that is over', async () => {
    const running = await anAudit({ status: 'assessing', lastSeenAt: new Date().toISOString() }, { kind: 'check' })
    await answer(running.id, 'item-1', 'New one.')
    expect(await get(at('ai-suggestions'))).toMatchObject({ run: null, suggestions: [] })
  })

  it('says how far it is, and nothing that only the server needs', async () => {
    const until = new Date(Date.now() + DAY_MS / 2).toISOString()
    const run = await anAudit({ status: 'queued', resumeAfter: until, categoriesDone: 1, categoriesTotal: 2 })
    await world.repo.updateRun(run.id, { jobState: { ...auditStateOf(run), answered: 1, filled: 1, waiting: ['item-2'], reasons: ['kept to itself'] } })
    await world.repo.addPage(run.id, { url: 'https://example.com/x', finalUrl: null, httpStatus: null, accessStatus: 'ok', accessDetail: null, title: null, text: null, accessibilitySnapshot: null, screenshotPath: null, contentHash: null })
    const body = await get(at('evidence-runs/latest'))
    expect(body.run.audit).toEqual({ answered: 1, filled: 1, waiting: 1, continuesAt: until, stopping: false })
    // There may be hundreds of them, and nothing shows them.
    expect(body.pages).toEqual([])
    for (const word of ['jobState', 'kept to itself', TEST_SERVER, 'stopRequested', 'lastSeenAt']) expect(JSON.stringify(body)).not.toContain(word)
  })

  it('has no such progress when it is another kind of run', async () => {
    await anAudit({ status: 'completed' }, { kind: 'check' })
    expect((await get(at('evidence-runs/latest'))).run).toMatchObject({ kind: 'check', audit: null })
  })

  it('replays an answer read from a saved screen with the screens its quotes came from', async () => {
    const who = await account()
    const saving = await finishedSaving(world, { app: { appUrl: APP_URL }, who: [who], project: P1 })
    const [, quoted] = await savePages(world, saving.id, who, [{ at: '/settings' }, { at: '/settings/privacy' }])
    const run = await anAudit({ status: 'completed' })
    const suggestion = await answer(run.id, 'item-1', 'It says so.', quoted.pageId)
    const body = await get(`/api/suggestions/${suggestion.id}/steps`)
    expect(body.steps.map((s: { id: string }) => s.id)).toEqual([quoted.id])
    expect(body.changes).toEqual([])
  })

  it('replays the visit of an item that was looked for in the app', async () => {
    const who = await account()
    const run = await anAudit({ status: 'completed' })
    const [step] = await savePages(world, run.id, who, [{ at: '/family' }], 'item-1')
    const suggestion = await answer(run.id, 'item-1', 'It says so.', step.pageId)
    expect((await get(`/api/suggestions/${suggestion.id}/steps`)).steps.map((s: { id: string }) => s.id)).toEqual([step.id])
  })

  it.each(['all', 'unfinished'])('is not assessed again (%s)', async (scope) => {
    const run = await anAudit({ status: 'partial', uncheckedItemIds: ['item-2'] })
    const res = await request(world.app).post(at(`evidence-runs/${run.id}/reassess`)).set(as('auditor')).send({ scope })
    expect([res.status, res.body.error]).toEqual([409, 'Use Audit the rest instead.'])
    expect(world.enqueued).toEqual([])
  })
})

describe('while audits of the whole checklist are off', () => {
  const OFF = 'Checking the whole checklist at once is switched off for now. Pick up to 5 items instead.'
  beforeEach(() => open({ autoDeps: { wholeAudit: false } }))

  it('offers none, for a project and for a new one', async () => {
    const mine = await request(world.app).get(at('audit-offer')).set(as('head'))
    expect([mine.status, mine.body.error]).toEqual([404, OFF])
    expect((await offerForNew('platform=Example&items=2')).status).toBe(404)
  })

  it('refuses to start one, even when everything is ready', async () => {
    await account()
    const res = await start()
    expect([res.status, res.body.error]).toEqual([409, OFF])
    expect(world.enqueued).toEqual([])
  })

  it('still stops one that is running', async () => {
    const audit = await anAudit({ status: 'assessing' })
    expect((await stop(audit.id)).status).toBe(202)
  })

  it('tells someone without access nothing about it', async () => {
    const res = await request(world.app).get(at('audit-offer')).set(as('stranger'))
    expect(res.body.error).not.toBe(OFF)
  })
})
