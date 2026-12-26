import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startFixtureSite, unusedPort, type FixtureSite } from '../../../fixtures/site.js'
import { createGuardedContext, gotoGuarded, isOwnChrome, openRunContext } from '../../../../src/features/evidence/browser.js'
import { USER_AGENT } from '../../../../src/features/evidence/config.js'
import { createUrlGuard, type UrlGuard } from '../../../../src/features/evidence/urlGuard.js'
import { createSessionPool, type SessionPoolOptions } from '../../../../src/features/evidence/appSession.js'
import type { SavedSignIn, SavedSignInStore } from '../../../../src/features/evidence/appSignIn.js'
import { openSignInWindow } from '../../../../src/features/evidence/appSignInLive.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'

/**
 * Own-Chrome mode: the audit drives a Chrome the auditor started, which loads pages itself on the
 * auditor's connection and with its own identity. Each address is still checked by the guard first.
 * The Chrome here is a test Chrome reached through its remote-control port, as the real one is.
 */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS })

let site: FixtureSite
let remote: Browser
let connected: Browser
let guard: UrlGuard

beforeAll(async () => {
  site = await startFixtureSite()
  guard = createUrlGuard({ allowedPrivateHosts: [`127.0.0.1:${site.port}`] })
  const debugPort = await unusedPort()
  remote = await chromium.launch({ args: [`--remote-debugging-port=${debugPort}`] })
  connected = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`)
})

afterAll(async () => {
  await connected.close()
  await remote.close()
  await site.close()
})

const userAgentsFor = (path: string): string[] => site.requests().filter((r) => r.path === path).map((r) => r.userAgent)

async function open(path: string, ownBrowser: boolean) {
  const { context, violations } = await createGuardedContext(connected, guard, { ownBrowser, followPageRedirects: true })
  const page = await context.newPage()
  const nav = await gotoGuarded(page, `${site.url}${path}`, guard, 10_000)
  return { context, page, nav, violations }
}

describe('own-Chrome mode on', () => {
  it("loads the page from Chrome itself, with Chrome's own identity", async () => {
    const { context, nav } = await open('/privacy', true)
    try {
      expect(nav.blockedReason).toBeNull()
      const agents = userAgentsFor('/privacy')
      expect(agents.at(-1)).toMatch(/Chrome\//)
      expect(agents.at(-1)).not.toContain(USER_AGENT)
    } finally {
      await context.close()
    }
  })

  it('never contacts an address the guard refuses', async () => {
    const before = site.forbiddenHits()
    const { context, page, violations } = await open('/privacy', true)
    try {
      await page.evaluate((url) => fetch(url, { mode: 'no-cors' }).catch(() => null), `${site.internalUrl}/fetch`)
      expect(site.forbiddenHits()).toBe(before)
      expect(violations.some((v) => v.startsWith(site.internalUrl))).toBe(true)
    } finally {
      await context.close()
    }
  })

  it('records a redirect to a refused address and reports the navigation as blocked', async () => {
    const { context, nav, violations } = await open('/redirect-internal', true)
    try {
      expect(nav.blockedReason).not.toBeNull()
      expect(violations.some((v) => v.startsWith(site.internalUrl))).toBe(true)
    } finally {
      await context.close()
    }
  })

  it('opens a normal allowed page and reports its address', async () => {
    const { context, nav } = await open('/redirect-ok', true)
    try {
      expect(nav.blockedReason).toBeNull()
      expect(nav.finalUrl).toBe(`${site.url}/privacy`)
    } finally {
      await context.close()
    }
  })
})

describe('own-Chrome mode off', () => {
  it('still has our server make the request, with the audit bot identity', async () => {
    const { context, nav } = await open('/help', false)
    try {
      expect(nav.blockedReason).toBeNull()
      expect(userAgentsFor('/help').at(-1)).toBe(USER_AGENT)
    } finally {
      await context.close()
    }
  })
})

describe('the app audit session', () => {
  it('opens in own-Chrome mode when it is switched on, keeping Chrome’s own identity', async () => {
    const saved = { endpoint: process.env.BROWSER_WS_ENDPOINT, own: process.env.BROWSER_OWN_CHROME }
    const world = await startAppWorld()
    process.env.BROWSER_WS_ENDPOINT = 'http://127.0.0.1:1'
    process.env.BROWSER_OWN_CHROME = 'on'
    const pool = createSessionPool({
      browser: connected,
      baseGuard: world.baseGuard,
      app: world.app,
      accounts: [world.teen],
      secretKey: world.secretKey,
      signal: world.abort.signal,
      aborted: world.aborted,
    })
    try {
      const session = await pool.open(world.teen.id)
      const agent = await session.page.evaluate(() => navigator.userAgent)
      expect(agent).toMatch(/Chrome\//)
      expect(agent).not.toContain(USER_AGENT)
    } finally {
      await pool.closeAll()
      await world.close()
      if (saved.endpoint === undefined) delete process.env.BROWSER_WS_ENDPOINT
      else process.env.BROWSER_WS_ENDPOINT = saved.endpoint
      if (saved.own === undefined) delete process.env.BROWSER_OWN_CHROME
      else process.env.BROWSER_OWN_CHROME = saved.own
    }
  })
})

describe("a single account's own-Chrome run and saved sign-ins", () => {
  it("neither loads nor saves a saved sign-in: the Chrome's own profile keeps it", async () => {
    const saved = { endpoint: process.env.BROWSER_WS_ENDPOINT, own: process.env.BROWSER_OWN_CHROME }
    const world = await startAppWorld()
    process.env.BROWSER_WS_ENDPOINT = 'http://127.0.0.1:1'
    process.env.BROWSER_OWN_CHROME = 'on'
    const calls: string[] = []
    const pool = createSessionPool({
      browser: connected,
      baseGuard: world.baseGuard,
      app: world.app,
      accounts: [world.teen],
      secretKey: world.secretKey,
      signal: world.abort.signal,
      aborted: world.aborted,
      signIns: {
        load: async (id) => {
          calls.push(`load ${id}`)
          return null
        },
        save: async (id) => {
          calls.push(`save ${id}`)
          return true
        },
      },
    })
    try {
      await pool.open(world.teen.id)
      pool.noteSignedIn(world.teen.id, true)
      // The auditor's own profile is never read as an account's sign-in.
      expect(await pool.signInOf(world.teen.id)).toBeNull()
      expect([...(await pool.saveSignIns())]).toEqual([])
      await pool.closeAll()
      expect(calls).toEqual([])
    } finally {
      await pool.closeAll()
      await world.close()
      if (saved.endpoint === undefined) delete process.env.BROWSER_WS_ENDPOINT
      else process.env.BROWSER_WS_ENDPOINT = saved.endpoint
      if (saved.own === undefined) delete process.env.BROWSER_OWN_CHROME
      else process.env.BROWSER_OWN_CHROME = saved.own
    }
  })
})

describe("borrowing the Chrome's own profile", () => {
  const openRun = (abort = new AbortController()) =>
    openRunContext({
      browser: connected,
      guard,
      signal: abort.signal,
      aborted: new Promise<null>(() => undefined),
      timeoutMs: 10_000,
      logUrl: 'test',
      followPageRedirects: true,
      ownBrowser: true,
      borrowProfile: true,
    })
  const profile = () => connected.contexts()[0]
  const cookieAt = (page: Page) => page.evaluate(() => document.cookie)

  it("uses the profile's own cookies, as a sign-in made there once", async () => {
    await profile().addCookies([{ name: 'known', value: 'device', url: site.url }])
    const run = await openRun()
    try {
      const page = await run!.newPage()
      expect(page.context()).toBe(profile())
      await gotoGuarded(page, `${site.url}/privacy`, guard, 10_000)
      expect(await cookieAt(page)).toContain('known=device')
    } finally {
      await run!.end()
      await profile().clearCookies()
    }
  })

  it('still never contacts an address the guard refuses, and records it', async () => {
    const before = site.forbiddenHits()
    const run = await openRun()
    try {
      const page = await run!.newPage()
      await gotoGuarded(page, `${site.url}/privacy`, guard, 10_000)
      await page.evaluate((url) => fetch(url, { mode: 'no-cors' }).catch(() => null), `${site.internalUrl}/fetch`)
      expect(site.forbiddenHits()).toBe(before)
      expect(run!.violations.some((v) => v.startsWith(site.internalUrl))).toBe(true)
    } finally {
      await run!.end()
    }
  })

  it('still reports a redirect to a refused address as blocked', async () => {
    const run = await openRun()
    try {
      const nav = await gotoGuarded(await run!.newPage(), `${site.url}/redirect-internal`, guard, 10_000)
      expect(nav.blockedReason).not.toBeNull()
    } finally {
      await run!.end()
    }
  })

  it('on end closes only its own pages, takes the guard off and leaves Chrome open', async () => {
    const other = await profile().newPage()
    const run = await openRun()
    const own = await run!.newPage()
    await run!.end()
    try {
      expect(own.isClosed()).toBe(true)
      expect(other.isClosed()).toBe(false)
      expect(connected.isConnected()).toBe(true)
      const before = site.forbiddenHits()
      await other.goto(`${site.url}/privacy`)
      await other.evaluate((url) => fetch(url, { mode: 'no-cors' }).catch(() => null), `${site.internalUrl}/fetch`)
      expect(site.forbiddenHits()).toBeGreaterThan(before)
    } finally {
      await other.close()
    }
  })

  it('can be ended twice, and an abort closes its pages but not Chrome', async () => {
    const abort = new AbortController()
    const run = await openRun(abort)
    const own = await run!.newPage()
    abort.abort()
    await vi.waitFor(() => expect(own.isClosed()).toBe(true))
    await run!.end()
    await expect(run!.end()).resolves.toBeUndefined()
    expect(connected.isConnected()).toBe(true)
  })

  it('opens no page once the run has ended or been stopped, and leaves none behind in the profile', async () => {
    const pagesBefore = profile().pages().length
    const ended = await openRun()
    await ended!.end()
    await expect(ended!.newPage()).rejects.toThrow()

    const abort = new AbortController()
    const stopped = await openRun(abort)
    const opening = stopped!.newPage()
    abort.abort()
    await expect(opening).rejects.toThrow()
    await vi.waitFor(() => expect(profile().pages().length).toBe(pagesBefore))
  })
})

describe('the app audit session in own-Chrome mode', () => {
  const saved = { endpoint: process.env.BROWSER_WS_ENDPOINT, own: process.env.BROWSER_OWN_CHROME }
  afterEach(() => {
    if (saved.endpoint === undefined) delete process.env.BROWSER_WS_ENDPOINT
    else process.env.BROWSER_WS_ENDPOINT = saved.endpoint
    if (saved.own === undefined) delete process.env.BROWSER_OWN_CHROME
    else process.env.BROWSER_OWN_CHROME = saved.own
  })

  const useOwnChrome = (): void => {
    process.env.BROWSER_WS_ENDPOINT = 'http://127.0.0.1:1'
    process.env.BROWSER_OWN_CHROME = 'on'
  }

  async function poolWith(own: boolean, accounts: 'one' | 'two') {
    const world = await startAppWorld()
    if (own) useOwnChrome()
    else delete process.env.BROWSER_OWN_CHROME
    const pool = createSessionPool({
      browser: connected,
      baseGuard: world.baseGuard,
      app: world.app,
      accounts: accounts === 'one' ? [world.teen] : [world.teen, world.adult],
      secretKey: world.secretKey,
      signal: world.abort.signal,
      aborted: world.aborted,
    })
    return { world, pool }
  }

  it("with one test account, runs in Chrome's own profile and leaves Chrome open", async () => {
    const { world, pool } = await poolWith(true, 'one')
    try {
      const session = await pool.open(world.teen.id)
      expect(session.page.context()).toBe(connected.contexts()[0])
    } finally {
      await pool.closeAll()
      await world.close()
    }
    expect(connected.isConnected()).toBe(true)
  })

  /** A sign-in kept earlier: a cookie, and a value the app stored in the browser. */
  const kept = (world: AppWorld): SavedSignIn => ({
    cookies: [{ name: 'device', value: 'c-1', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }],
    origins: [{ origin: world.social.url, localStorage: [{ name: 'device', value: 'token-local' }] }],
  })

  function storeWith(signIn: SavedSignIn): SavedSignInStore & { saved: SavedSignIn[] } {
    const store = {
      saved: [] as SavedSignIn[],
      load: async () => signIn,
      save: async (_id: string, next: SavedSignIn) => {
        store.saved = [...store.saved, next]
        return true
      },
    }
    return store
  }

  it.each<[string, (world: AppWorld) => Partial<SessionPoolOptions>]>([
    ['the account is connected', (world) => ({ accounts: [{ ...world.teen, connection: 'connected' }] })],
    ['the caller wants a session of its own', () => ({ borrowProfile: false })],
  ])("with one test account, opens a fresh session with its saved sign-in when %s", async (_when, options) => {
    const world = await startAppWorld()
    useOwnChrome()
    const store = storeWith(kept(world))
    const pool = createSessionPool({
      browser: connected,
      baseGuard: world.baseGuard,
      app: world.app,
      accounts: [world.teen],
      secretKey: world.secretKey,
      signal: world.abort.signal,
      aborted: world.aborted,
      signIns: store,
      ...options(world),
    })
    try {
      const session = await pool.open(world.teen.id)
      const own = connected.contexts()[0]
      expect(session.page.context()).not.toBe(own)
      expect((await session.page.context().cookies()).map((c) => c.name)).toEqual(['device'])
      expect(await session.page.evaluate(() => localStorage.getItem('device'))).toBe('token-local')
      expect(await own.cookies()).toEqual([])
      pool.noteSignedIn(world.teen.id, true)
      await pool.closeAll()
      expect(store.saved[0]?.cookies.map((c) => c.name)).toEqual(['device'])
    } finally {
      await pool.closeAll()
      await world.close()
    }
  })

  it("a sign-in window opens a session of its own, not Chrome's own profile, whose sign-in is never saved", async () => {
    const world = await startAppWorld()
    useOwnChrome()
    const window = await openSignInWindow({
      projectId: world.teen.projectId,
      account: world.teen,
      app: world.app,
      browser: connected,
      baseGuard: world.baseGuard,
      secretKey: world.secretKey,
      signIns: storeWith({ cookies: [], origins: [] }),
    })
    try {
      expect(window.page().context()).not.toBe(connected.contexts()[0])
    } finally {
      await window.cancel()
      await world.close()
    }
  })

  it('with two test accounts, gives each a fresh session of its own', async () => {
    const { world, pool } = await poolWith(true, 'two')
    try {
      const teen = await pool.open(world.teen.id)
      const adult = await pool.open(world.adult.id)
      expect(teen.page.context()).not.toBe(connected.contexts()[0])
      expect(adult.page.context()).not.toBe(teen.page.context())
    } finally {
      await pool.closeAll()
      await world.close()
    }
  })

  it('with own-Chrome mode off, keeps a fresh session', async () => {
    const { world, pool } = await poolWith(false, 'one')
    try {
      const session = await pool.open(world.teen.id)
      expect(session.page.context()).not.toBe(connected.contexts()[0])
    } finally {
      await pool.closeAll()
      await world.close()
    }
  })
})

describe('isOwnChrome', () => {
  const saved = { endpoint: process.env.BROWSER_WS_ENDPOINT, own: process.env.BROWSER_OWN_CHROME }

  afterEach(() => {
    for (const [name, value] of [
      ['BROWSER_WS_ENDPOINT', saved.endpoint],
      ['BROWSER_OWN_CHROME', saved.own],
    ] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })

  it('is on with both settings', () => {
    process.env.BROWSER_WS_ENDPOINT = 'http://127.0.0.1:9222'
    process.env.BROWSER_OWN_CHROME = 'on'
    expect(isOwnChrome()).toBe(true)
  })

  it('is off with only the browser address: the existing remote-browser use', () => {
    process.env.BROWSER_WS_ENDPOINT = 'http://127.0.0.1:9222'
    delete process.env.BROWSER_OWN_CHROME
    expect(isOwnChrome()).toBe(false)
  })

  it('is off with only the own-Chrome flag', () => {
    delete process.env.BROWSER_WS_ENDPOINT
    process.env.BROWSER_OWN_CHROME = 'on'
    expect(isOwnChrome()).toBe(false)
  })
})
