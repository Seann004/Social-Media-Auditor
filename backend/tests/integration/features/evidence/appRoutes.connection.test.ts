import type { SupabaseClient } from '@supabase/supabase-js'
import express from 'express'
import request from 'supertest'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSignInStore, type SavedSignIn, type SavedSignInStore } from '../../../../src/features/evidence/appSignIn.js'
import { closeAllSignInWindows, signInWindowOf } from '../../../../src/features/evidence/appSignInLive.js'
import type { TestAccount } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createEvidenceModule } from '../../../../src/features/evidence/index.js'
import { makeWorld, P1, P2, P3, SECRET, TEST_SECRET_KEY, TEST_SERVER, USERS, type World, type WorldOptions } from '../../../../src/features/evidence/routesTestKit.js'
import { startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { resetTables, supabase, tables } from '../../../helpers/fakeSupabase.js'

/** Connecting a test account and checking it again, over the real addresses of the server, on a real browser and the practice app. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 2 })

const NOT_LOADED = "The app's page didn't load on this server."
const NOT_OPENED = "The app's page couldn't be opened on this server. Try again in a few minutes."
const RUN_ACTIVE = "A check is running on this project. Try again once it's finished."
const WINDOW_OPEN = 'A sign-in window is open on this project. Finish or cancel it first.'
const PROJECT_BUSY = 'Something else is starting on this project. Try again in a moment.'
const BY_HAND = "Confirmed by a person. SafetyAudit couldn't check it itself."
const SAVING = "The app's screens are being saved. Try again once that's finished."

let app: AppWorld
let world: World
let accountId: string
const tellReconnect = vi.fn<(account: TestAccount, why: string, at: string) => Promise<void>>()

const worldWith = (over: WorldOptions = {}): World =>
  makeWorld({
    ...over,
    appDeps: { guard: () => app.baseGuard, signInBrowser: async () => app.browser, connectionCheck: { secondLookMs: 0, timeoutMs: 20_000 }, notices: { tellReconnect }, ...over.appDeps },
  })

const as = (user: keyof typeof USERS) => world.auth(USERS[user])
const accounts = (project = P1) => `/api/projects/${project}/test-accounts`
const post = (path: string, body: object = {}, user: keyof typeof USERS = 'auditor') => request(world.app).post(path).set(as(user)).send(body)
const connect = (id = accountId) => post(`${accounts()}/${id}/sign-in`)
const checkAgain = (id = accountId) => post(`${accounts()}/${id}/check`)
const edit = (body: object) => request(world.app).patch(`${accounts()}/${accountId}`).set(as('auditor')).send(body)
const done = (windowId: string, body: object = {}) => post(`/api/projects/${P1}/sign-in-windows/${windowId}/done`, body)
const picture = (windowId: string) => request(world.app).get(`/api/projects/${P1}/sign-in-windows/${windowId}/picture`).set(as('auditor'))
const account = async (): Promise<TestAccount> => (await world.appRepo.getTestAccount(accountId))!
const setAppPage = (path: string) => world.appRepo.saveAppSource(P1, { appUrl: `${app.social.url}${path}`, loginDomains: [] }, USERS.auditor.userId)

/** A check that is going on: the run is made and never starts, as when it waits its turn. */
const startRun = () => world.repo.createRun({ projectId: P1, startedBy: USERS.auditor.userId, scope: 'all', source: 'app', checkedItemIds: ['item-1'] })

/** The savings of the app's screens, newest first. */
const savings = (project = P1) => world.repo.listCollectRuns(project, 10)
/** A saving of the app's screens that is going on. */
const startSaving = (project = P1) => world.repo.createRun({ projectId: project, startedBy: USERS.auditor.userId, scope: 'all', source: 'app', kind: 'collect', server: TEST_SERVER })

async function store(): Promise<SavedSignInStore> {
  return createSignInStore({ repo: world.appRepo, key: TEST_SECRET_KEY, projectId: P1, app: (await world.appRepo.getAppSource(P1))! })
}
const sidOf = (signIn: SavedSignIn | null): string | undefined => signIn?.cookies.find((c) => c.name === 'sid')?.value

/** A sign-in the practice app takes, as a person made it once. */
async function goodSignIn(): Promise<SavedSignIn> {
  const res = await fetch(`${app.social.url}/login`, {
    method: 'POST',
    body: new URLSearchParams({ username: app.teen.loginName, password: TEEN_PASSWORD }),
    redirect: 'manual',
  })
  const value = /sid=([0-9a-f]+)/.exec(res.headers.get('set-cookie') ?? '')![1]
  return { cookies: [{ name: 'sid', value, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] }
}

/** Keeps a good sign-in for the account, as after it was connected. */
async function connected(checkedAt = '2026-12-01T08:00:00.000Z'): Promise<SavedSignIn> {
  const signIn = await goodSignIn()
  await (await store()).save(accountId, signIn)
  await world.appRepo.updateTestAccount(accountId, { connection: 'connected', connectionCheckedAt: checkedAt })
  return signIn
}

/** Opens a window that is already signed in to the practice app. */
async function openSignedIn(): Promise<string> {
  const windowId = (await connect()).body.windowId as string
  const [cookie] = (await goodSignIn()).cookies
  await signInWindowOf(windowId)!.page().context().addCookies([cookie])
  return windowId
}

beforeEach(async () => {
  tellReconnect.mockReset().mockResolvedValue(undefined)
  app = await startAppWorld()
  world = worldWith()
  await setAppPage('/start')
  const added = await post(accounts(), { label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: app.teen.loginName, password: TEEN_PASSWORD, handles: ['teen15'] })
  accountId = added.body.account.id as string
})

afterEach(async () => {
  await closeAllSignInWindows()
  await app.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

describe('connecting an account', () => {
  it('starts out not connected', async () => {
    const setup = await request(world.app).get(`/api/projects/${P1}/app-setup`).set(as('auditor'))
    expect(setup.body.accounts[0]).toMatchObject({ connection: 'not_connected', connectionNote: null, connectionCheckedAt: null })
  })

  it('Done too early says so, and the window stays open', async () => {
    const windowId = (await connect()).body.windowId as string
    const res = await done(windowId)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ connected: false, canKeep: false, note: 'Nobody is signed in yet. Sign in on the picture, then press Done.' })
    expect((await picture(windowId)).status).toBe(200)
    expect(await account()).toMatchObject({ connection: 'not_connected' })
  })

  it('Done when signed in connects the account and closes the window', async () => {
    const windowId = await openSignedIn()
    const before = Date.now()
    const res = await done(windowId)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ connected: true, canKeep: false, note: null })
    expect((await picture(windowId)).status).toBe(404)
    const now = await account()
    expect(now).toMatchObject({ connection: 'connected', connectionNote: null })
    expect(Date.parse(now.connectionCheckedAt!)).toBeGreaterThanOrEqual(before)
    expect(sidOf(await (await store()).load(accountId))).toMatch(/^[0-9a-f]+$/)
  })

  it('an app that turns visitors away: SafetyAudit can\'t tell, and a person may keep the sign-in', async () => {
    await setAppPage('/members')
    const windowId = await openSignedIn()
    const unsure = await done(windowId)
    expect(unsure.body).toEqual({ connected: false, canKeep: true, note: "The app answered with an error (429), so SafetyAudit can't tell." })
    expect(await account()).toMatchObject({ connection: 'not_connected' })
    const kept = await done(windowId, { keep: true })
    expect(kept.body).toEqual({ connected: true, canKeep: false, note: BY_HAND })
    expect(await account()).toMatchObject({ connection: 'connected', connectionNote: BY_HAND })
  })

  it('takes only an empty body or keep: true', async () => {
    const windowId = (await connect()).body.windowId as string
    for (const body of [{ keep: 'yes' }, { keep: false }, { keep: true, more: 1 }]) expect((await done(windowId, body)).status).toBe(400)
  })
})

describe("saving the app's screens after an account is connected", () => {
  it('starts by itself, once, however often Done is pressed', async () => {
    const windowId = await openSignedIn()
    await done(windowId, { keep: 'yes' })
    expect(await savings()).toEqual([])
    const both = await Promise.all([done(windowId), done(windowId)])
    expect(both.map((r) => r.body.connected)).toEqual([true, true])
    const runs = await savings()
    expect(runs).toMatchObject([{ kind: 'collect', source: 'app', scope: 'all', status: 'queued', startedBy: USERS.auditor.userId, server: TEST_SERVER }])
    expect(world.enqueued).toEqual([runs[0].id])
  })

  it("starts only once the sign-in window has closed: until then the account isn't opened", async () => {
    const windowId = await openSignedIn()
    const create = world.repo.createRun.bind(world.repo)
    let wasOpen: boolean | null = null
    vi.spyOn(world.repo, 'createRun').mockImplementation(async (input) => {
      wasOpen = signInWindowOf(windowId) !== null
      return create(input)
    })
    await done(windowId)
    expect(wasOpen).toBe(false)
  })

  it('does not start while nobody is signed in', async () => {
    const windowId = (await connect()).body.windowId as string
    expect((await done(windowId)).body.connected).toBe(false)
    expect(await savings()).toEqual([])
  })

  it('does not start a second time while one is going on', async () => {
    const windowId = await openSignedIn()
    const going = await startSaving()
    expect((await done(windowId)).body.connected).toBe(true)
    expect((await savings()).map((r) => r.id)).toEqual([going.id])
    expect(world.enqueued).toEqual([])
  })

  it('starts when the one before was lost with its server, and ends that one', async () => {
    const lost = await world.repo.createRun({ projectId: P1, startedBy: null, scope: 'all', source: 'app', kind: 'collect', server: 'railway:another' })
    await world.repo.updateRun(lost.id, { status: 'capturing', lastSeenAt: new Date(Date.now() - 11 * 60_000).toISOString() })
    await done(await openSignedIn())
    const [now, before] = await savings()
    expect(now).toMatchObject({ status: 'queued', server: TEST_SERVER })
    expect(before).toMatchObject({ id: lost.id, status: 'failed', error: "Saving the app's screens was cut off: its server stopped." })
    expect(before.finishedAt).not.toBeNull()
  })

  it('does not start for an audit that was submitted: its answers can no longer change', async () => {
    world.audit.submission.set(P1, 'pending_review')
    expect((await done(await openSignedIn())).body.connected).toBe(true)
    expect(await savings()).toEqual([])
  })

  it("leaves the account connected when it can't be started, and logs that", async () => {
    vi.spyOn(world.repo, 'createRun').mockRejectedValue(new Error('store down'))
    const res = await done(await openSignedIn())
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ connected: true, canKeep: false, note: null })
    expect(await account()).toMatchObject({ connection: 'connected' })
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('store down')
  })
})

describe("while the app's screens are being saved", () => {
  let secondId: string

  beforeEach(async () => {
    await connected()
    const added = await post(accounts(), { label: 'Adult 30', ageGroup: 'adult', age: 30, loginName: app.adult.loginName, password: 'Adult-Pass-222', handles: ['adult30'] })
    secondId = added.body.account.id as string
    await startSaving()
  })

  const remove = (id: string) => request(world.app).delete(`${accounts()}/${id}`).set(as('auditor'))

  it('a second account can be connected', async () => {
    expect((await connect(secondId)).status).toBe(201)
  })

  it('a connected one is neither checked nor given another login, with the reason', async () => {
    for (const res of [await checkAgain(), await connect(), await edit({ password: 'New-Pass-222' })]) {
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ error: SAVING })
    }
  })

  it('neither is removed, with the reason', async () => {
    for (const id of [accountId, secondId]) {
      const res = await remove(id)
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ error: SAVING })
      expect(await world.appRepo.getTestAccount(id)).not.toBeNull()
    }
  })

  it('a check can be started: it waits its turn', async () => {
    expect((await post(`/api/projects/${P1}/app-runs`, { itemIds: ['item-1'] })).status).toBe(202)
  })
})

describe("while another project saves the app's screens with the shared accounts", () => {
  const IN_USE = "A check on another project is using the test accounts. Try again once it's finished."

  beforeEach(async () => {
    await connected()
    await world.appRepo.linkAppSource(P3, (await world.appRepo.getAppSource(P1))!, USERS.auditorP3.userId)
    await startSaving(P3)
  })

  it('they are neither checked nor removed where they belong', async () => {
    for (const res of [await checkAgain(), await request(world.app).delete(`${accounts()}/${accountId}`).set(as('auditor'))]) {
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ error: IN_USE })
    }
  })

  it('that project keeps using them until it has finished', async () => {
    const res = await request(world.app)
      .put(`/api/projects/${P3}/app-source`)
      .set(as('auditorP3'))
      .send({ appUrl: 'https://example.com', loginDomains: [] })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: SAVING })
    expect((await world.appRepo.getAppSource(P3))?.sharedFromProjectId).toBe(P1)
  })
})

describe('checking an account again', () => {
  it('on a good sign-in: connected, with the new time and the sign-in as the app renewed it', async () => {
    const old = await connected()
    app.social.setMode({ renewSessions: true })
    const res = await checkAgain()
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ account: { id: accountId, connection: 'connected', connectionNote: null }, note: null })
    expect(Date.parse(res.body.account.connectionCheckedAt)).toBeGreaterThan(Date.now() - 60_000)
    const kept = sidOf(await (await store()).load(accountId))
    expect(kept).toMatch(/^[0-9a-f]+$/)
    expect(kept).not.toBe(sidOf(old))
    expect(tellReconnect).not.toHaveBeenCalled()
  })

  it('on an expired sign-in: needs reconnecting, keeps the last good time, and tells one person once', async () => {
    await connected('2026-12-01T08:00:00.000Z')
    app.social.setMode({ expireSessions: true })
    const res = await checkAgain()
    expect(res.status).toBe(200)
    const why = 'The app asks this account to log in.'
    expect(res.body).toMatchObject({ account: { connection: 'needs_reconnect', connectionNote: why, connectionCheckedAt: '2026-12-01T08:00:00.000Z' }, note: why })
    expect(tellReconnect).toHaveBeenCalledTimes(1)
    expect(tellReconnect.mock.calls[0]).toMatchObject([{ id: accountId, connection: 'needs_reconnect' }, why, expect.any(String)])
    expect((await checkAgain()).body.account.connection).toBe('needs_reconnect')
    expect(tellReconnect).toHaveBeenCalledTimes(1)
  })

  it('answers without waiting for the notice to be sent', async () => {
    await connected()
    app.social.setMode({ expireSessions: true })
    tellReconnect.mockReturnValue(new Promise(() => undefined))
    expect((await checkAgain()).body.account.connection).toBe('needs_reconnect')
  })

  it('when the app does not load: the state stays, and the reason is given', async () => {
    world = worldWith({ repo: world.repo as never, appRepo: world.appRepo, appDeps: { connectionCheck: { secondLookMs: 0, timeoutMs: 2_000 } } })
    await connected()
    await setAppPage('/hang')
    const res = await checkAgain()
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ account: { connection: 'connected', connectionNote: null, connectionCheckedAt: '2026-12-01T08:00:00.000Z' }, note: NOT_LOADED })
    expect(tellReconnect).not.toHaveBeenCalled()
  })

  it("on a good sign-in: saves the app's screens again, so nobody signs in for that", async () => {
    await connected()
    await checkAgain()
    const runs = await savings()
    expect(runs).toMatchObject([{ kind: 'collect', status: 'queued', startedBy: USERS.auditor.userId }])
    expect(world.enqueued).toEqual([runs[0].id])
  })

  it.each([
    ['an expired sign-in', async () => app.social.setMode({ expireSessions: true })],
    ["an app that can't tell", () => setAppPage('/members')],
  ])('on %s: saves nothing, so the screens that are there stay in use', async (_why, arrange) => {
    await connected()
    await arrange()
    await checkAgain()
    expect(await savings()).toEqual([])
  })

  it("when SafetyAudit can't tell: the state stays, and the sign-in is kept as the app renewed it", async () => {
    await connected()
    await setAppPage('/members')
    app.social.setMode({ renewSessions: true })
    const res = await checkAgain()
    expect(res.body).toMatchObject({ account: { connection: 'connected', connectionCheckedAt: '2026-12-01T08:00:00.000Z' }, note: "The app answered with an error (429), so SafetyAudit can't tell." })
    // The app ended the old one as it renewed it: keeping that would sign the account out.
    const cookie = `sid=${sidOf(await (await store()).load(accountId))}`
    expect((await fetch(`${app.social.url}/home`, { headers: { cookie }, redirect: 'manual' })).status).toBe(200)
  })

  it("when SafetyAudit can't tell and the app took the cookie away: the kept sign-in stays", async () => {
    const kept = await connected()
    await setAppPage('/members')
    app.social.setMode({ expireSessions: true })
    const res = await checkAgain()
    expect(res.body).toMatchObject({ account: { connection: 'connected' }, note: "The app answered with an error (429), so SafetyAudit can't tell." })
    expect(sidOf(await (await store()).load(accountId))).toBe(sidOf(kept))
  })

  it('when the renewed sign-in can not be saved: the state stays, and says so', async () => {
    await connected()
    vi.spyOn(world.appRepo, 'setSavedSignIn').mockRejectedValue(new Error('store down'))
    const res = await checkAgain()
    expect(res.body).toMatchObject({ account: { connectionCheckedAt: '2026-12-01T08:00:00.000Z' }, note: "The sign-in couldn't be saved. Press Check again." })
  })

  it('on an account that was never connected: asks to connect it first', async () => {
    const res = await checkAgain()
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'Connect this account first.' })
  })

  it('brings back an account that needed reconnecting, when the app takes its sign-in again', async () => {
    await connected()
    await world.appRepo.updateTestAccount(accountId, { connection: 'needs_reconnect', connectionNote: 'It was signed out.' })
    expect((await checkAgain()).body.account).toMatchObject({ connection: 'connected', connectionNote: null })
  })
})

describe('an app that can not be opened on this server', () => {
  it('Connect says that, not a general error', async () => {
    await world.appRepo.saveAppSource(P1, { appUrl: 'http://10.0.0.1/start', loginDomains: [] }, USERS.auditor.userId)
    const res = await connect()
    expect(res.status).toBe(502)
    expect(res.body).toEqual({ error: NOT_OPENED })
    // Nothing is left open: the next try is not refused as a second window.
    expect((await connect()).status).toBe(502)
  })

  it('so do Connect and Check again when no browser starts', async () => {
    world = worldWith({ repo: world.repo as never, appRepo: world.appRepo, appDeps: { signInBrowser: async () => Promise.reject(new Error('no browser')) } })
    await connected()
    for (const res of [await connect(), await checkAgain()]) {
      expect(res.status).toBe(502)
      expect(res.body).toEqual({ error: NOT_OPENED })
    }
  })
})

describe('an account in use', () => {
  it('is neither connected nor checked while a check is running', async () => {
    await connected()
    await startRun()
    for (const res of [await connect(), await checkAgain()]) {
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ error: RUN_ACTIVE })
    }
  })

  it('is free again once a check was lost with its server', async () => {
    await connected()
    const run = await startRun()
    await world.repo.updateRun(run.id, { status: 'capturing', startedAt: new Date(Date.now() - 24 * 3_600_000).toISOString() })
    expect((await checkAgain()).status).toBe(200)
    expect((await world.repo.getRun(run.id))?.status).toBe('failed')
  })

  it('is reconnected and checked at any time once it needs reconnecting: the check has stopped using it', async () => {
    await connected()
    await world.appRepo.updateTestAccount(accountId, { connection: 'needs_reconnect' })
    await startRun()
    expect((await checkAgain()).status).toBe(200)
    await world.appRepo.updateTestAccount(accountId, { connection: 'needs_reconnect' })
    expect((await connect()).status).toBe(201)
  })

  it('keeps its password and login name until the check has finished; its label can change', async () => {
    await connected()
    await startRun()
    for (const body of [{ password: 'New-Pass-222' }, { loginName: 'other15@example.com' }]) {
      const res = await edit(body)
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ error: RUN_ACTIVE })
    }
    expect((await edit({ label: 'Teen B', loginName: app.teen.loginName })).status).toBe(200)
    expect(await account()).toMatchObject({ label: 'Teen B', loginName: app.teen.loginName, connection: 'connected' })
  })

  it('keeps them while a sign-in window is open too, whose Done would keep the old login\'s sign-in', async () => {
    expect((await connect()).status).toBe(201)
    const res = await edit({ password: 'New-Pass-222' })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: WINDOW_OPEN })
    expect((await edit({ label: 'Teen B' })).status).toBe(200)
  })

  it('is not checked while a sign-in window is open', async () => {
    await connected()
    expect((await connect()).status).toBe(201)
    const res = await checkAgain()
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: WINDOW_OPEN })
  })
})

describe('two at the same moment', () => {
  it('Connect twice opens one window', async () => {
    const both = await Promise.all([connect(), connect()])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
  })

  it('a check of the app is refused while the sign-in is being checked, with a reason that fits', async () => {
    await connected()
    world = worldWith({ repo: world.repo as never, appRepo: world.appRepo, appDeps: { connectionCheck: { secondLookMs: 1_500 } } })
    const checking = checkAgain().then((r) => r)
    await vi.waitFor(() => expect(app.browser.contexts().length).toBeGreaterThan(0), { timeout: 10_000, interval: 20 })
    const run = await post(`/api/projects/${P1}/app-runs`, { itemIds: ['item-1'] })
    expect(run.status).toBe(409)
    expect(run.body).toEqual({ error: PROJECT_BUSY })
    expect((await connect()).body).toEqual({ error: PROJECT_BUSY })
    expect((await edit({ password: 'New-Pass-222' })).body).toEqual({ error: PROJECT_BUSY })
    expect((await request(world.app).delete(`${accounts()}/${accountId}`).set(as('auditor'))).body).toEqual({ error: PROJECT_BUSY })
    expect((await checking).body.account.connection).toBe('connected')
    // The project is free again afterwards; the account is in use for saving its screens again.
    expect((await connect()).body).toEqual({ error: SAVING })
  })
})

describe('a new password or login name', () => {
  it.each([{ password: 'New-Pass-222' }, { loginName: 'other15@example.com' }])('%j: not connected any more, and one try at the password is allowed again', async (body) => {
    await connected()
    await world.appRepo.updateTestAccount(accountId, { connection: 'needs_reconnect', connectionNote: 'It was signed out.', passwordTriedAt: '2026-12-27T01:00:00.000Z' })
    const res = await edit(body)
    expect(res.status).toBe(200)
    expect(res.body.account).toMatchObject({ connection: 'not_connected', connectionNote: null, connectionCheckedAt: null })
    expect(await account()).toMatchObject({ passwordTriedAt: null })
    expect(await world.appRepo.getSavedSignIn(accountId)).toBeNull()
  })

  it('a database that fails while this is decided does not keep the project locked', async () => {
    await connected()
    vi.spyOn(world.repo, 'activeRun').mockRejectedValueOnce(new Error('database down')).mockRejectedValueOnce(new Error('database down'))
    expect((await edit({ password: 'New-Pass-222' })).status).toBe(500)
    expect((await checkAgain()).status).toBe(500)
    expect((await edit({ password: 'New-Pass-222' })).status).toBe(200)
  })

  it('any other edit leaves the connection alone', async () => {
    await connected()
    expect((await edit({ age: 14 })).body.account).toMatchObject({ connection: 'connected', connectionCheckedAt: '2026-12-01T08:00:00.000Z' })
  })
})

describe('refusals', () => {
  it("another project's account is not found, and a stranger is refused", async () => {
    expect((await post(`${accounts(P2)}/${accountId}/check`, {}, 'auditorP2')).status).toBe(404)
    expect((await post(`${accounts(P2)}/${accountId}/sign-in`, {}, 'auditorP2')).status).toBe(404)
    expect((await post(`${accounts()}/${accountId}/check`, {}, 'stranger')).status).toBe(403)
  })

  it("an app whose address isn't saved: asks for it, and leaves the project free", async () => {
    vi.spyOn(world.appRepo, 'getAppSource').mockResolvedValue(null)
    for (const res of [await connect(), await checkAgain()]) {
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ error: "Save the app's address first." })
    }
  })

  it('a server without its secret key says that this is not set up', async () => {
    world = worldWith({ repo: world.repo as never, appRepo: world.appRepo, secretKey: null })
    for (const res of [await connect(), await checkAgain()]) {
      expect(res.status).toBe(503)
      expect(res.body.error).toContain('EVIDENCE_SECRET_KEY')
    }
  })
})

describe('the evidence feature as the server builds it', () => {
  it("puts a notice under the head auditor's bell when Check again finds an account signed out", async () => {
    resetTables({ User: [{ userId: USERS.head.userId, userName: 'Hana', userEmail: 'hana@example.test' }], Notification: [] })
    const env = { JWT_SECRET: SECRET, SUPABASE_SERVICE_ROLE_KEY: 'k', EVIDENCE_SECRET_KEY: TEST_SECRET_KEY.toString('base64'), EVIDENCE_ALLOWED_PRIVATE_HOSTS: `127.0.0.1:${app.social.port}` }
    const module = createEvidenceModule(env, { admin: () => supabase as unknown as SupabaseClient, repo: world.repo, screenshots: world.repo, audit: world.audit, appRepo: world.appRepo })
    const server = express().use('/api', ...module.routers)
    await connected()
    app.social.setMode({ expireSessions: true })
    const res = await request(server).post(`${accounts()}/${accountId}/check`).set(as('auditor')).send({})
    expect(res.body.account.connection).toBe('needs_reconnect')
    await vi.waitFor(() => expect(tables.Notification).toEqual([expect.objectContaining({ userId: USERS.head.userId, kind: 'account_reconnect', title: 'Teen 15 needs reconnecting' })]), { timeout: 5_000 })
  })
})

describe('what the server says', () => {
  it('holds no password, login cookie or saved sign-in, in an answer or a log', async () => {
    const windowId = await openSignedIn()
    const first = await done(windowId)
    const [saving] = await savings()
    await world.repo.updateRun(saving.id, { status: 'completed' })
    const answers = [first, await checkAgain(), await edit({ label: 'Teen B' })]
    app.social.setMode({ expireSessions: true })
    const kept = sidOf(await (await store()).load(accountId))!
    const blob = (await world.appRepo.getSavedSignIn(accountId))!
    const all = [...answers, await checkAgain(), await request(world.app).get(`/api/projects/${P1}/app-setup`).set(as('auditor'))]
    const said = [...all.map((r) => JSON.stringify(r.body)), JSON.stringify(vi.mocked(console.error).mock?.calls ?? [])].join('\n')
    const { passwordCiphertext } = await account()
    for (const secret of [TEEN_PASSWORD, kept, blob, passwordCiphertext]) expect(said).not.toContain(secret)
  })
})
