import request from 'supertest'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { closeAllSignInWindows, SIGN_IN_WINDOW_LEFT_MS, signInWindowOf } from '../../../../src/features/evidence/appSignInLive.js'
import { P1, P2, USERS, makeWorld, type World } from '../../../../src/features/evidence/routesTestKit.js'
import { startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** The sign-in window's routes, on a real browser and the fake practice app, with the in-memory database. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 2 })

let app: AppWorld
let world: World
let accountId: string
let logs: MockInstance[]

beforeEach(async () => {
  logs = [vi.spyOn(console, 'error').mockImplementation(() => undefined)]
  app = await startAppWorld()
  world = makeWorld({ appDeps: { guard: () => app.baseGuard, signInBrowser: async () => app.browser, connectionCheck: { secondLookMs: 0 } } })
  // Its visitors get the sign-in form there, and an account its home page.
  await world.appRepo.saveAppSource(P1, { appUrl: `${app.social.url}/start`, loginDomains: [] }, USERS.auditor.userId)
  const added = await request(world.app)
    .post(`/api/projects/${P1}/test-accounts`)
    .set(world.auth(USERS.auditor))
    .send({ label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: app.teen.loginName, password: TEEN_PASSWORD, handles: ['teen15'] })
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

const as = (user: keyof typeof USERS) => world.auth(USERS[user])
const openPath = (project = P1, account = accountId) => `/api/projects/${project}/test-accounts/${account}/sign-in`
const windowPath = (windowId: string, project = P1) => `/api/projects/${project}/sign-in-windows/${windowId}`
const open = (user: keyof typeof USERS = 'auditor') => request(world.app).post(openPath()).set(as(user)).send({})

/** Opens a window and signs the teen in through it, as the auditor would by hand. */
async function openAndSignIn(): Promise<string> {
  const windowId = (await open()).body.windowId as string
  const page = signInWindowOf(windowId)!.page()
  const centre = async (selector: string) => {
    const box = (await page.locator(selector).first().boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const post = (path: string, body: object) => request(world.app).post(`${windowPath(windowId)}/${path}`).set(as('auditor')).send(body)
  expect((await post('click', await centre('input[name="username"]'))).status).toBe(204)
  expect((await post('keys', { text: app.teen.loginName })).status).toBe(204)
  expect((await post('click', await centre('input[type="password"]'))).status).toBe(204)
  expect((await post('keys', { text: TEEN_PASSWORD })).status).toBe(204)
  expect((await post('keys', { key: 'Enter' })).status).toBe(204)
  await page.getByRole('link', { name: 'Messages' }).waitFor({ timeout: TEST_TIMEOUT_MS })
  return windowId
}

const setup = async () => (await request(world.app).get(`/api/projects/${P1}/app-setup`).set(as('auditor'))).body

describe('opening a sign-in window and signing in through it', () => {
  it('opens on the app, shows its picture, and Done saves the sign-in', async () => {
    expect((await setup()).accounts[0].hasSavedSignIn).toBe(false)
    const windowId = await openAndSignIn()
    const picture = await request(world.app).get(`${windowPath(windowId)}/picture`).set(as('auditor'))
    expect(picture.status).toBe(200)
    expect(picture.headers['content-type']).toBe('image/jpeg')
    const done = await request(world.app).post(`${windowPath(windowId)}/done`).set(as('auditor')).send({})
    expect(done.status).toBe(200)
    expect(done.body).toEqual({ connected: true, canKeep: false, note: null })
    expect(signInWindowOf(windowId)).toBeNull()
    const after = await setup()
    expect(after.accounts[0].hasSavedSignIn).toBe(true)
    expect(JSON.stringify(after)).not.toContain('signIn"')
  })

  it('Cancel closes the window and saves nothing', async () => {
    const windowId = await openAndSignIn()
    expect((await request(world.app).delete(windowPath(windowId)).set(as('auditor'))).status).toBe(204)
    expect((await setup()).accounts[0].hasSavedSignIn).toBe(false)
  })
})

describe('a window left behind by a page that was closed', () => {
  const pictureOf = (windowId: string) => request(world.app).get(`${windowPath(windowId)}/picture`).set(as('auditor'))
  const startCheck = () => request(world.app).post(`/api/projects/${P1}/app-runs`).set(as('auditor')).send({ itemIds: ['item-1'] })
  /** Moves the clock on by the time after which nobody looks at a window any more. */
  const nobodyLooks = (): void => {
    const clock = Date.now
    vi.spyOn(Date, 'now').mockImplementation(() => clock() + SIGN_IN_WINDOW_LEFT_MS)
  }

  it('makes way for the next one', async () => {
    const left = (await open()).body.windowId as string
    nobodyLooks()
    const next = await open()
    expect(next.status).toBe(201)
    expect((await pictureOf(left)).status).toBe(404)
    expect((await pictureOf(next.body.windowId as string)).status).toBe(200)
  })

  it('makes way for a check', async () => {
    const left = (await open()).body.windowId as string
    expect((await startCheck()).body.error).toBe('A sign-in window is open on this project. Finish or cancel it first.')
    nobodyLooks()
    expect((await startCheck()).status).toBe(202)
    expect((await pictureOf(left)).status).toBe(404)
  })
})

describe('refusals', () => {
  it('a second window on the project is refused while one is open', async () => {
    expect((await open()).status).toBe(201)
    const second = await open()
    expect(second.status).toBe(409)
  })

  it('a window is refused while an app run is going on the project', async () => {
    vi.spyOn(world.repo, 'activeRun').mockResolvedValue({ id: 'run-1', capturedInRunId: 'run-1', source: 'app' } as never)
    expect((await open()).status).toBe(409)
  })

  it('an app run is refused while a window is open', async () => {
    expect((await open()).status).toBe(201)
    const run = await request(world.app).post(`/api/projects/${P1}/app-runs`).set(as('auditor')).send({ itemIds: ['i1'] })
    expect(run.status).toBe(409)
  })

  it('a click outside the picture is refused', async () => {
    const windowId = (await open()).body.windowId as string
    const res = await request(world.app).post(`${windowPath(windowId)}/click`).set(as('auditor')).send({ x: 50_000, y: 10 })
    expect(res.status).toBe(400)
  })

  it("another project's window, or a closed one, is not found", async () => {
    const windowId = (await open()).body.windowId as string
    expect((await request(world.app).get(`${windowPath(windowId, P2)}/picture`).set(as('auditorP2'))).status).toBe(404)
    await request(world.app).delete(windowPath(windowId)).set(as('auditor'))
    expect((await request(world.app).get(`${windowPath(windowId)}/picture`).set(as('auditor'))).status).toBe(404)
    expect((await request(world.app).post(`${windowPath(windowId)}/done`).set(as('auditor')).send({})).status).toBe(404)
  })

  it('a user who is not on the project is refused', async () => {
    expect((await open('stranger')).status).toBe(403)
  })

  it('a server without the secret key refuses to open one', async () => {
    world = makeWorld({ secretKey: null, appDeps: { guard: () => app.baseGuard, signInBrowser: async () => app.browser } })
    expect((await request(world.app).post(openPath()).set(as('auditor')).send({})).status).toBe(503)
  })

  it('a failed input logs only its kind, never the typed text', async () => {
    const windowId = (await open()).body.windowId as string
    await signInWindowOf(windowId)!.cancel()
    await request(world.app).post(`${windowPath(windowId)}/keys`).set(as('auditor')).send({ text: 'secret-typed-text' })
    for (const log of logs) expect(JSON.stringify(log.mock.calls)).not.toContain('secret-typed-text')
  })
})
