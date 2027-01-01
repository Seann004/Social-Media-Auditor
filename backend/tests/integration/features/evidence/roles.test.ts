import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createItemKindRouter } from '../../../../src/features/evidence/itemKindRoutes.js'
import { createMemoryRepoRepository, type MemoryRepoRepository } from '../../../../src/features/evidence/memoryRepoRepository.js'
import { createRepoRouter } from '../../../../src/features/evidence/repoRoutes.js'
import { createProjectLock } from '../../../../src/features/evidence/routeSupport.js'
import { P1, TEST_SERVER, USERS, makeWorld, seedResult, type World } from '../../../../src/features/evidence/routesTestKit.js'

/** Who may do what with the AI: the head auditor sets it up, an auditor runs it, and both look. Nothing here opens a browser. */
const NO_ACCESS = 'You do not have access to this project.'
const ONLY_HEAD = 'Only the head auditor of this project can change the AI set-up.'
const ONLY_AUDITOR = 'Only an auditor on this project can run AI checks.'
const OUTSIDERS = ['headP2', 'admin', 'stranger'] as const

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'
type Action = readonly [name: string, method: Method, path: string, body?: object]

/** `:account`, `:suggestion`, `:page`, `:quote`, `:run` and `:audit` stand for what `setup` made. */
const project = (path: string): string => `/projects/${P1}/${path}`
const point = { x: 5, y: 5 }
const path = [{ x: 5, y: 5, t: 0 }, { x: 9, y: 5, t: 50 }]

const SET_UP: Action[] = [
  ['save the app address', 'put', project('app-source'), { appUrl: 'https://example.com/', loginDomains: [] }],
  ['add an account', 'post', project('test-accounts'), { label: 'New', ageGroup: 'adult', age: 30, loginName: 'new@example.test', password: 'Made-Up-1' }],
  ['edit an account', 'patch', project('test-accounts/:account'), { label: 'Renamed' }],
  ['remove an account', 'delete', project('test-accounts/:account')],
  ['check an account', 'post', project('test-accounts/:account/check')],
  ['open the sign-in window', 'post', project('test-accounts/:account/sign-in'), {}],
  ['see the sign-in window', 'get', project('sign-in-windows/w-1/picture')],
  ['click in the sign-in window', 'post', project('sign-in-windows/w-1/click'), point],
  ['type in the sign-in window', 'post', project('sign-in-windows/w-1/keys'), { text: 'a' }],
  ['drag in the sign-in window', 'post', project('sign-in-windows/w-1/drag'), { path }],
  ['finish the sign-in window', 'post', project('sign-in-windows/w-1/done'), {}],
  ['cancel the sign-in window', 'delete', project('sign-in-windows/w-1')],
  ['save the repository', 'put', project('repo-source'), { repoUrl: 'https://github.com/octo/other' }],
]

const RUN: Action[] = [
  ['save page links', 'post', project('evidence-sources'), { startUrls: ['https://example.com/'] }],
  ['start a pages check', 'post', project('evidence-runs')],
  ['assess again', 'post', project('evidence-runs/:run/reassess'), { scope: 'all' }],
  ['start an app check', 'post', project('app-runs'), { itemIds: ['item-1'] }],
  ['start a code check', 'post', project('repo-runs'), { itemIds: ['item-1'] }],
  ['see the price of a whole audit', 'get', project('audit-offer')],
  ['start a whole audit', 'post', project('audits'), {}],
  ['label the items by kind', 'post', project('item-kinds')],
  ['click in a bot check', 'post', project('app-runs/r-1/live/click'), point],
  ['type in a bot check', 'post', project('app-runs/r-1/live/keys'), { text: 'a' }],
  ['drag in a bot check', 'post', project('app-runs/r-1/live/drag'), { path }],
]

const LOOK: Action[] = [
  ['see the page links', 'get', project('evidence-sources')],
  ['see the app set-up', 'get', project('app-setup')],
  ['see the repository', 'get', project('repo-source')],
  ['see which items can be checked', 'get', project('item-places')],
  ['see the latest run', 'get', project('evidence-runs/latest')],
  ['see the AI answers', 'get', project('ai-suggestions')],
  ['see the settings changed', 'get', project('evidence-runs/:run/app-changes')],
  ['see the steps', 'get', '/suggestions/:suggestion/steps'],
  ['see the code found', 'get', '/suggestions/:suggestion/code'],
  ['see a page screenshot', 'get', '/evidence/screenshots/page/:page'],
  ['see a quote screenshot', 'get', '/evidence/screenshots/quote/:quote'],
  ['watch a run', 'get', project('app-runs/r-1/live')],
  ['see the picture of a run', 'get', project('app-runs/r-1/live/picture')],
  ['stop a whole audit', 'post', project('audits/:audit/stop')],
]

interface Ready {
  world: World
  repoRepo: MemoryRepoRepository
  send(action: Action, user?: keyof typeof USERS): request.Test
}

async function setup(): Promise<Ready> {
  // A browser that never opens: the sign-in window then answers 502, which is past the question of who may ask.
  const world = makeWorld({ appDeps: { signInBrowser: () => Promise.reject(new Error('no browser in this test')) } })
  const repoRepo = createMemoryRepoRepository()
  const shared = { audit: world.audit, sessions: world.sessions, aiConfigured: true }
  world.app.use(
    '/api',
    createRepoRouter({ ...shared, repo: world.repo, repoRepo, queue: world.queue, acquire: createProjectLock() }),
    createItemKindRouter({ ...shared, apiKey: 'made-up', model: 'made-up', classify: async () => ({ answers: new Map(), tokens: 0, failedCalls: 0, stoppedByCap: false }) }),
  )
  await world.appRepo.saveAppSource(P1, { appUrl: 'https://example.com/', loginDomains: [] }, USERS.head.userId)
  const account = await world.appRepo.addTestAccount({
    id: 'acc-1', projectId: P1, label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen@example.test', handles: [], untouched: false, passwordCiphertext: 'x', createdBy: null,
  })
  await world.appRepo.updateTestAccount(account.id, { connection: 'connected', connectionCheckedAt: '2026-12-26T08:00:00.000Z' })
  await repoRepo.saveRepoSource(P1, { repoUrl: 'https://github.com/octo/app', owner: 'octo', name: 'app', branch: null }, null)
  await world.repo.saveSource(P1, ['https://example.com/'], USERS.auditor.userId)
  const { run, suggestion, pageId, quoteId } = await seedResult(world.repo, P1)
  vi.spyOn(world.repo, 'signedUrl').mockResolvedValue('https://signed.test/x')
  const ids: Record<string, string> = { account: account.id, run: run.id, suggestion: suggestion.id, page: pageId, quote: quoteId, audit: 'audit-1' }
  const send = ([, method, route, body]: Action, user?: keyof typeof USERS): request.Test => {
    const asked = request(world.app)[method](`/api${route.replace(/:(\w+)/g, (_all, name: string) => ids[name])}`)
    const signed = user ? asked.set(world.auth(USERS[user])) : asked
    return body === undefined ? signed : signed.send(body)
  }
  return { world, repoRepo, send }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

const named = (actions: Action[]): [string, Action][] => actions.map((action) => [action[0], action])

describe.each([
  ['the head auditor sets up', SET_UP, 'head', 'auditor', ONLY_HEAD],
  ['an auditor runs', RUN, 'auditor', 'head', ONLY_AUDITOR],
] as const)('%s', (_rule, actions, allowed, other, sentence) => {
  it.each(named(actions))('%s', async (_name, action) => {
    expect([401, 403]).not.toContain((await (await setup()).send(action, allowed)).status)
    const { world, repoRepo, send } = await setup()
    const before = [await world.appRepo.listTestAccounts(P1), await world.appRepo.getAppSource(P1), await repoRepo.getRepoSource(P1), await world.repo.latestRun(P1)]
    const refused = await send(action, other)
    expect([refused.status, refused.body]).toEqual([403, { error: sentence }])
    for (const who of OUTSIDERS) {
      const res = await send(action, who)
      expect([who, res.status, res.body]).toEqual([who, 403, { error: NO_ACCESS }])
    }
    expect((await send(action)).status).toBe(401)
    // Nothing was started, and nothing of the set-up changed.
    expect(world.enqueued).toEqual([])
    expect([await world.appRepo.listTestAccounts(P1), await world.appRepo.getAppSource(P1), await repoRepo.getRepoSource(P1), await world.repo.latestRun(P1)]).toEqual(before)
  })
})

describe('both look', () => {
  it.each(named(LOOK))('%s', async (_name, action) => {
    const { send } = await setup()
    for (const who of ['head', 'auditor'] as const) expect([401, 403]).not.toContain((await send(action, who)).status)
    for (const who of OUTSIDERS) {
      const res = await send(action, who)
      expect([who, res.status, res.body]).toEqual([who, 403, { error: NO_ACCESS }])
    }
    expect((await send(action)).status).toBe(401)
  })

  it('and either of them stops a whole audit that runs', async () => {
    for (const who of ['head', 'auditor'] as const) {
      const { world, send } = await setup()
      const run = await world.repo.createRun({ projectId: P1, startedBy: USERS.auditor.userId, scope: 'all', source: 'app', kind: 'audit', server: TEST_SERVER, checkedItemIds: ['item-1'] })
      await world.repo.updateRun(run.id, { status: 'assessing', lastSeenAt: new Date().toISOString() })
      world.working.add(run.id)
      expect((await send(['stop', 'post', project(`audits/${run.id}/stop`)], who)).status).toBe(202)
      expect(world.stopped).toEqual([run.id])
    }
  })
})

describe('what was decided before stays', () => {
  it('only an auditor accepts an AI answer', async () => {
    const { send } = await setup()
    const accept: Action = ['accept', 'post', '/suggestions/:suggestion/decision', { decision: 'accepted' }]
    expect((await send(accept, 'head')).status).toBe(403)
    expect((await send(accept, 'auditor')).status).not.toBe(403)
  })

  it('only the head auditor records the permission for public pages', async () => {
    const { send } = await setup()
    const permit: Action = ['permit', 'put', project('evidence-permission'), { granted: true }]
    expect((await send(permit, 'auditor')).status).toBe(403)
    expect((await send(permit, 'head')).status).toBe(200)
  })
})
