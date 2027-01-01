import request from 'supertest'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createSessionPool, type AppSession, type AppSessionPool } from '../../../../src/features/evidence/appSession.js'
import { endWait, liveRunOf, registerLiveRun, resetLiveRuns, startWait } from '../../../../src/features/evidence/liveRun.js'
import { P1, USERS, makeWorld, type World } from '../../../../src/features/evidence/routesTestKit.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** The live view's routes: watching a website run and clearing a bot check in it. A real page on the fake puzzle. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 2 })

const RUN_ID = 'live-run-1'
const NOT_WAITING = 'The run is not waiting at a check.'
const CODE = '987654'

let app: AppWorld
let pool: AppSessionPool
let session: AppSession
let world: World
let logs: MockInstance[]

beforeEach(async () => {
  logs = [vi.spyOn(console, 'error').mockImplementation(() => undefined), vi.spyOn(console, 'log').mockImplementation(() => undefined), vi.spyOn(console, 'warn').mockImplementation(() => undefined)]
  app = await startAppWorld()
  pool = createSessionPool({
    browser: app.browser,
    baseGuard: app.baseGuard,
    app: app.app,
    accounts: [app.teen],
    secretKey: app.secretKey,
    signal: app.abort.signal,
    aborted: app.aborted,
  })
  session = await pool.open(app.teen.id)
  await session.gotoInApp(`${app.social.url}/puzzle`)
  registerLiveRun({ runId: RUN_ID, projectId: P1, session: () => ({ page: () => session.page, livePicture: () => session.livePicture() }), allowProviders: () => undefined })
  world = makeWorld()
})

afterEach(async () => {
  resetLiveRuns()
  await pool.closeAll()
  await app.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

const base = `/api/projects/${P1}/app-runs/${RUN_ID}/live`
const get = (path: string, user: keyof typeof USERS = 'auditor') => request(world.app).get(path).set(world.auth(USERS[user]))
const post = (path: string, body: object, user: keyof typeof USERS = 'auditor') => request(world.app).post(path).set(world.auth(USERS[user])).send(body)

/** A drag from the knob's centre 280 px to the right, in 10 steps 40 ms apart. */
async function dragPath() {
  const box = (await session.page.locator('#knob').boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  return Array.from({ length: 11 }, (_, i) => ({ x: x + i * 28, y, t: i * 40 }))
}

describe('who may watch a run', () => {
  it.each(['auditor', 'head'] as const)('a %s of the project gets the state and the picture', async (who) => {
    const state = await get(base, who)
    expect(state.status).toBe(200)
    expect(state.body).toEqual({ waiting: null })
    const picture = await get(`${base}/picture`, who)
    expect(picture.status).toBe(200)
    expect(picture.headers['content-type']).toBe('image/jpeg')
    expect(picture.headers['cache-control']).toBe('no-store')
    // The website is on another origin: the browser hides the size headers unless the reply exposes them.
    expect(picture.headers['access-control-expose-headers']).toMatch(/X-Page-Width/i)
    expect(picture.headers['access-control-expose-headers']).toMatch(/X-Page-Height/i)
    expect(Number(picture.headers['x-page-width'])).toBeGreaterThan(0)
    expect(Number(picture.headers['x-page-height'])).toBeGreaterThan(0)
    expect((picture.body as Buffer).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
  })

  it('only an auditor counts as someone who can clear a bot check', async () => {
    startWait(RUN_ID, 'The page asks to prove the visitor is human.', 300_000)
    expect((await get(base, 'head')).status).toBe(200)
    expect(liveRunOf(RUN_ID)?.wait?.watched).toBe(false)
    expect((await get(base, 'auditor')).status).toBe(200)
    expect(liveRunOf(RUN_ID)?.wait?.watched).toBe(true)
  })

  // The project gate every route uses answers 403 to a user without access to the project.
  it('a user of another project is refused', async () => {
    expect((await get(base, 'auditorP2')).status).toBe(403)
    expect((await get(`${base}/picture`, 'auditorP2')).status).toBe(403)
    startWait(RUN_ID, 'The page asks to prove the visitor is human.', 300_000)
    expect((await post(`${base}/click`, { x: 5, y: 5 }, 'auditorP2')).status).toBe(403)
    expect(liveRunOf(RUN_ID)?.wait).toMatchObject({ watched: false, touched: false })
  })

  it('an unknown or finished run gets not found', async () => {
    expect((await get(`/api/projects/${P1}/app-runs/nope/live`)).status).toBe(404)
    resetLiveRuns()
    expect((await get(base)).status).toBe(404)
    expect((await get(`${base}/picture`)).status).toBe(404)
  })
})

describe('input outside a wait', () => {
  it('is refused and the page does not change', async () => {
    const res = await post(`${base}/drag`, { path: await dragPath() })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: NOT_WAITING })
    expect((await post(`${base}/click`, { x: 5, y: 5 })).status).toBe(409)
    expect((await post(`${base}/keys`, { key: 'Enter' })).status).toBe(409)
    expect(await session.page.title()).toBe('Security check')
  })
})

describe('bad input is refused before it reaches the page', () => {
  beforeEach(() => startWait(RUN_ID, 'The page asks to prove the visitor is human.', 300_000))

  it.each([
    ['a click beyond the page width', 'click', { x: 100_000, y: 5 }],
    ['a click at a negative place', 'click', { x: -1, y: 5 }],
    ['a click that is not a number', 'click', { x: 'left', y: 5 }],
    ['a drag of 10 000 points', 'drag', { path: Array.from({ length: 10_000 }, (_, i) => ({ x: 5, y: 5, t: i })) }],
    ['a drag of one point', 'drag', { path: [{ x: 5, y: 5, t: 0 }] }],
    ['a drag whose times go backwards', 'drag', { path: [{ x: 5, y: 5, t: 50 }, { x: 6, y: 5, t: 10 }] }],
    ['a drag longer than 10 seconds', 'drag', { path: [{ x: 5, y: 5, t: 0 }, { x: 6, y: 5, t: 10_001 }] }],
    ['keys with both text and a key', 'keys', { text: '12', key: 'Enter' }],
    ['keys with neither', 'keys', {}],
    ['text longer than 64 characters', 'keys', { text: 'x'.repeat(65) }],
    ['a key that is not allowed', 'keys', { key: 'Control' }],
  ])('%s', async (_name, kind, body) => {
    const res = await post(`${base}/${kind}`, body)
    // A body over the server's size limit is refused as too large before the route reads it.
    expect([400, 413]).toContain(res.status)
    expect(liveRunOf(RUN_ID)?.wait?.touched).toBe(false)
    expect(await session.page.title()).toBe('Security check')
  })
})

describe('while the run waits at a check', () => {
  beforeEach(() => startWait(RUN_ID, 'The page asks to prove the visitor is human.', 300_000))

  it('opening the live view counts as watching and shows the reason and time left', async () => {
    const res = await get(base)
    expect(res.status).toBe(200)
    expect(res.body.waiting.reason).toBe('The page asks to prove the visitor is human.')
    expect(res.body.waiting.secondsLeft).toBeGreaterThan(290)
    expect(liveRunOf(RUN_ID)?.wait?.watched).toBe(true)
  })

  it('a drag along the slider clears the puzzle and counts as input', async () => {
    const res = await post(`${base}/drag`, { path: await dragPath() })
    expect(res.status).toBe(204)
    await expect.poll(() => session.page.title()).toBe('Feed')
    expect(endWait(RUN_ID)).toEqual({ watched: true, touched: true })
  })

  it('an input queued behind another is dropped when the wait ends before its turn', async () => {
    const first = post(`${base}/drag`, { path: (await dragPath()).map((p, i) => ({ ...p, t: i * 150 })) })
    const firstDone = first.then((res) => res)
    await new Promise((resolve) => setTimeout(resolve, 300))
    const second = post(`${base}/click`, { x: 5, y: 5 }).then((res) => res)
    await new Promise((resolve) => setTimeout(resolve, 100))
    endWait(RUN_ID, { cleared: true })
    expect((await firstDone).status).toBe(204)
    const late = await second
    expect(late.status).toBe(409)
    expect(late.body).toEqual({ error: NOT_WAITING })
  })

  it('a typed code clears the code check and is never logged', async () => {
    await session.gotoInApp(`${app.social.url}/code-check`)
    const box = (await session.page.locator('#code').boundingBox())!
    expect((await post(`${base}/click`, { x: box.x + 5, y: box.y + box.height / 2 })).status).toBe(204)
    expect((await post(`${base}/keys`, { text: CODE })).status).toBe(204)
    expect(await session.page.locator('#code').inputValue()).toBe(CODE)
    expect((await post(`${base}/keys`, { key: 'Enter' })).status).toBe(204)
    const printed = logs.flatMap((spy) => spy.mock.calls.flat().map((part) => (part instanceof Error ? `${part.message} ${part.stack}` : String(part))))
    expect(printed.join('\n')).not.toContain(CODE)
  })
})
