import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createSessionPool, type AppSession, type AppSessionPool, type SessionPoolOptions } from '../../../../src/features/evidence/appSession.js'
import { takeSignIn, type SavedSignIn, type SavedSignInStore } from '../../../../src/features/evidence/appSignIn.js'
import type { AppElement, AppView, TestAccount } from '../../../../src/features/evidence/appTypes.js'

/**
 * Each test account keeps its own sign-in between runs: saved during the run and when its sessions close, but only while the
 * account was seen signed in, and loaded when the next run opens it.
 */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS })

interface FakeStore extends SavedSignInStore {
  saved: ReadonlyMap<string, SavedSignIn>
  loads: string[]
  /** The accounts saved, in order. */
  saves: string[]
  /** A person's sign-in window stores another sign-in, while a run has the account open. */
  replace(accountId: string, signIn: SavedSignIn): void
}

/** `refuses`: how many saves the store turns down before it takes one. */
function fakeStore(opts: { failLoad?: boolean; refuses?: number } = {}): FakeStore {
  let refusals = opts.refuses ?? 0
  let known: ReadonlyMap<string, SavedSignIn | undefined> = new Map()
  const store: FakeStore = {
    saved: new Map(),
    loads: [],
    saves: [],
    async load(accountId) {
      store.loads = [...store.loads, accountId]
      known = new Map(known).set(accountId, store.saved.get(accountId))
      return opts.failLoad ? null : (store.saved.get(accountId) ?? null)
    },
    async save(accountId, signIn) {
      store.saves = [...store.saves, accountId]
      if (refusals > 0) {
        refusals -= 1
        return false
      }
      store.saved = new Map(store.saved).set(accountId, signIn)
      known = new Map(known).set(accountId, signIn)
      return true
    },
    async replacedSince(accountId) {
      return known.has(accountId) ? known.get(accountId) !== store.saved.get(accountId) : null
    },
    replace(accountId, signIn) {
      store.saved = new Map(store.saved).set(accountId, signIn)
    },
  }
  return store
}

let world: AppWorld
let pools: AppSessionPool[] = []

function poolWith(
  signIns?: SavedSignInStore,
  appPath = '/login',
  accounts: TestAccount[] = [world.teen, world.adult],
  extra: Partial<SessionPoolOptions> = {},
): AppSessionPool {
  const pool = createSessionPool({
    ...extra,
    browser: world.browser,
    baseGuard: world.baseGuard,
    app: { ...world.app, appUrl: `${world.social.url}${appPath}` },
    accounts,
    secretKey: world.secretKey,
    signal: world.abort.signal,
    aborted: world.aborted,
    signIns,
  })
  pools = [...pools, pool]
  return pool
}

beforeEach(async () => {
  world = await startAppWorld()
})

afterEach(async () => {
  await Promise.all(pools.map((pool) => pool.closeAll()))
  pools = []
  await world.close()
})

afterAll(async () => {
  await closeBrowser()
})

function find(view: AppView, role: string, name: string): AppElement {
  const found = view.elements.find((el) => el.role === role && el.name === name)
  if (found === undefined) throw new Error(`No ${role} "${name}" on the page.`)
  return found
}

async function signIn(session: AppSession): Promise<void> {
  const view = await session.read()
  const label = session.account.label
  await session.execute({ type: 'fill_credential', ref: find(view, 'textbox', 'Username').ref, account: label, field: 'login' })
  await session.execute({ type: 'fill_credential', ref: find(view, 'textbox', 'Password').ref, account: label, field: 'password' })
  await session.execute({ type: 'click', ref: find(view, 'button', 'Sign in').ref })
}

/** The app's address is its /login page, which shows the form either way; /home shows who is signed in, or sends to /login. */
async function isSignedIn(session: AppSession): Promise<boolean> {
  await session.gotoInApp(`${world.social.url}/home`)
  const view = await session.read()
  // The signed-in home links to Messages; the sign-in page does not.
  return view.elements.some((el) => el.role === 'link' && el.name === 'Messages')
}

/** Opens the account and signs it in, as a run does that then sees it signed in. */
async function signedInSession(pool: AppSessionPool, account: TestAccount): Promise<AppSession> {
  const session = await pool.open(account.id)
  await signIn(session)
  pool.noteSignedIn(account.id, true)
  return session
}

const cookieNames = (signIn: SavedSignIn | null | undefined): string[] => (signIn?.cookies ?? []).map((c) => c.name)

describe('saved sign-in per test account', () => {
  it("saves the account's sign-in when the run's sessions close", async () => {
    const store = fakeStore()
    const pool = poolWith(store)
    await signedInSession(pool, world.teen)
    await pool.closeAll()
    expect(cookieNames(store.saved.get(world.teen.id))).toContain('sid')
  })

  it('opens the account already signed in next run, with no new login attempt', async () => {
    const store = fakeStore()
    const first = poolWith(store)
    await signedInSession(first, world.teen)
    await first.closeAll()
    const attemptsBefore = world.social.state().loginAttempts.length

    const second = poolWith(store)
    const session = await second.open(world.teen.id)
    expect(await isSignedIn(session)).toBe(true)
    expect(world.social.state().loginAttempts.length).toBe(attemptsBefore)
  })

  it("never loads one account's sign-in into another account's session", async () => {
    const store = fakeStore()
    const first = poolWith(store)
    await signedInSession(first, world.teen)
    await first.closeAll()

    const second = poolWith(store)
    const adult = await second.open(world.adult.id)
    expect(await isSignedIn(adult)).toBe(false)
    expect(store.loads).toContain(world.adult.id)
  })

  it('opens signed out, and can still sign in, when loading gives nothing', async () => {
    const pool = poolWith(fakeStore({ failLoad: true }))
    const session = await pool.open(world.teen.id)
    expect(await isSignedIn(session)).toBe(false)
    await signIn(session)
    expect(await isSignedIn(session)).toBe(true)
  })

  it('opens signed out when the store throws while loading, and closes when it throws while saving', async () => {
    const store: SavedSignInStore = {
      load: () => Promise.reject(new Error('store down')),
      save: () => Promise.reject(new Error('store down')),
    }
    const pool = poolWith(store)
    const session = await pool.open(world.teen.id)
    expect(await isSignedIn(session)).toBe(false)
    await signIn(session)
    pool.noteSignedIn(world.teen.id, true)
    expect([...(await pool.saveSignIns())]).toEqual([])
    await expect(pool.closeAll()).resolves.toBeUndefined()
  })

  it('behaves as before with no store: each run signs in again', async () => {
    const first = poolWith()
    await signedInSession(first, world.teen)
    await first.closeAll()
    const second = poolWith()
    expect(await isSignedIn(await second.open(world.teen.id))).toBe(false)
  })
})

describe('a saved sign-in that cannot be put back', () => {
  /** A cookie the browser refuses, so that nothing can be put into the session. */
  const REFUSED: SavedSignIn = {
    cookies: [{ name: '__Host-sid', value: 'x', domain: '.127.0.0.1', path: '/deep', expires: -1, httpOnly: true, secure: false, sameSite: 'None' }],
    origins: [],
  }
  const connected = (): TestAccount => ({ ...world.teen, connection: 'connected' })

  it('does not open a connected account as a visitor, whose page would look signed out: the next try may work', async () => {
    const store = fakeStore()
    const first = poolWith(store)
    await signedInSession(first, world.teen)
    await first.closeAll()

    let isDown = true
    const flaky: SavedSignInStore = { ...store, load: (id) => (isDown ? Promise.reject(new Error('store down')) : store.load(id)) }
    const pool = poolWith(flaky, '/login', [connected(), world.adult])
    await expect(pool.open(world.teen.id)).rejects.toThrow('The saved sign-in of Teen 15 could not be put back.')
    expect(pool.get(world.teen.id)).toBeNull()
    isDown = false
    expect(await isSignedIn(await pool.open(world.teen.id))).toBe(true)
  })

  it('is one the browser refuses too', async () => {
    const pool = poolWith({ load: async () => REFUSED, save: async () => true }, '/login', [connected()])
    await expect(pool.open(world.teen.id)).rejects.toThrow('The saved sign-in of Teen 15 could not be put back.')
    expect(world.browser.contexts()).toEqual([])
  })

  it('opens an account that is not connected signed out, as before', async () => {
    const pool = poolWith({ load: async () => REFUSED, save: async () => true })
    expect(await isSignedIn(await pool.open(world.teen.id))).toBe(false)
  })
})

describe('whether an account was last seen signed in', () => {
  it('is no until somebody saw it, and no again once a page asks it to log in', async () => {
    const pool = poolWith(fakeStore())
    const session = await pool.open(world.teen.id)
    expect(pool.isSignedIn(world.teen.id)).toBe(false)
    pool.noteSignedIn(world.teen.id, true)
    expect(pool.isSignedIn(world.teen.id)).toBe(true)
    expect(pool.isSignedIn(world.adult.id)).toBe(false)
    await session.read()
    expect(pool.isSignedIn(world.teen.id)).toBe(false)
  })

  it('is no once the app sends it to its log-in address, also when that page asks for the name first', async () => {
    const pool = poolWith(fakeStore(), '/feed')
    const session = await pool.open(world.teen.id)
    pool.noteSignedIn(world.teen.id, true)
    expect(await session.read()).toMatchObject({ url: `${world.social.url}/login/name`, hasPasswordField: false })
    expect(pool.isSignedIn(world.teen.id)).toBe(false)
  })
})

describe('only a sign-in that was seen working is saved', () => {
  const earlier: SavedSignIn = { cookies: [], origins: [{ origin: 'https://earlier.test', localStorage: [] }] }

  it('saves nothing for an account nobody saw signed in, so an earlier good sign-in stays', async () => {
    const store = fakeStore()
    store.saved = new Map([[world.teen.id, earlier]])
    const pool = poolWith(store)
    await signIn(await pool.open(world.teen.id))
    await pool.closeAll()
    expect(store.saves).toEqual([])
    expect(store.saved.get(world.teen.id)).toBe(earlier)
  })

  it('saves nothing at the end for an account that was signed in and then signed out', async () => {
    const store = fakeStore()
    store.saved = new Map([[world.teen.id, earlier]])
    const pool = poolWith(store)
    await signedInSession(pool, world.teen)
    pool.noteSignedIn(world.teen.id, false)
    await pool.closeAll()
    expect(store.saves).toEqual([])
    expect(store.saved.get(world.teen.id)).toBe(earlier)
  })
})

describe('saving during the run', () => {
  it('writes the sign-in at once, and again only when it changed', async () => {
    const store = fakeStore()
    const pool = poolWith(store)
    const session = await signedInSession(pool, world.teen)
    expect([...(await pool.saveSignIns())]).toEqual([world.teen.id])
    // Unchanged, it is still the one that is stored.
    expect([...(await pool.saveSignIns())]).toEqual([world.teen.id])
    expect(store.saves).toEqual([world.teen.id])
    await session.page.evaluate(() => localStorage.setItem('theme', 'dark'))
    await pool.saveSignIns()
    expect(store.saves).toEqual([world.teen.id, world.teen.id])
    expect(store.saved.get(world.teen.id)?.origins[0]?.localStorage).toEqual([{ name: 'theme', value: 'dark' }])
  })

  it('tries again when the store did not take it', async () => {
    const store = fakeStore({ refuses: 1 })
    const pool = poolWith(store)
    await signedInSession(pool, world.teen)
    expect([...(await pool.saveSignIns())]).toEqual([])
    expect(store.saved.size).toBe(0)
    expect([...(await pool.saveSignIns())]).toEqual([world.teen.id])
    expect(cookieNames(store.saved.get(world.teen.id))).toContain('sid')
  })

  it('stops once any page read shows the log-in form, as when a setting is put back after the app signed the account out', async () => {
    const store = fakeStore()
    const pool = poolWith(store)
    const session = await signedInSession(pool, world.teen)
    await pool.saveSignIns()
    const kept = store.saved.get(world.teen.id)
    world.social.setMode({ expireSessions: true })
    await session.gotoInApp(`${world.social.url}/settings/privacy`)
    await session.read()
    expect([...(await pool.saveSignIns())]).toEqual([])
    expect(store.saved.get(world.teen.id)).toBe(kept)
  })

  it('does not name an account whose sign-in holds nothing, although the store took it', async () => {
    const pool = poolWith(fakeStore(), '/welcome')
    await pool.open(world.teen.id)
    pool.noteSignedIn(world.teen.id, true)
    expect([...(await pool.saveSignIns())]).toEqual([])
  })
})

/** Signs the account in on its own, as a person does in a sign-in window, and gives the sign-in that is then stored. */
async function signedInByAPerson(account: TestAccount): Promise<SavedSignIn> {
  const own = poolWith()
  await signedInSession(own, account)
  const signIn = await own.signInOf(account.id)
  if (signIn === null) throw new Error('The practice app gave no sign-in.')
  return signIn
}

const sidOf = (signIn: SavedSignIn | null | undefined): string | undefined => signIn?.cookies.find((c) => c.name === 'sid')?.value

describe('a sign-in that somebody else stored during the run', () => {
  it('is never replaced by the older one the run still holds', async () => {
    const store = fakeStore()
    const pool = poolWith(store)
    const session = await signedInSession(pool, world.teen)
    await pool.saveSignIns()
    const newer = await signedInByAPerson(world.teen)
    store.replace(world.teen.id, newer)
    await session.page.evaluate(() => localStorage.setItem('theme', 'dark'))
    expect([...(await pool.saveSignIns())]).toEqual([])
    await pool.closeAll()
    expect(store.saves).toEqual([world.teen.id])
    expect(store.saved.get(world.teen.id)).toBe(newer)
  })

  it("is left alone too when the run's own didn't change, and the run is told that its own isn't the stored one", async () => {
    const store = fakeStore()
    const pool = poolWith(store)
    await signedInSession(pool, world.teen)
    expect([...(await pool.saveSignIns())]).toEqual([world.teen.id])
    store.replace(world.teen.id, await signedInByAPerson(world.teen))
    expect([...(await pool.saveSignIns())]).toEqual([])
  })

  it('is no reason not to save when nobody can say whether there is one', async () => {
    const store = { ...fakeStore(), replacedSince: async () => null }
    const pool = poolWith(store)
    await signedInSession(pool, world.teen)
    expect([...(await pool.saveSignIns())]).toEqual([world.teen.id])
  })
})

describe('a long run whose accounts change', () => {
  const T1 = '2026-12-27T01:00:00.000Z'
  const T2 = '2026-12-27T02:00:00.000Z'
  const connected = (account: TestAccount, at: string): TestAccount => ({ ...account, connection: 'connected', connectionCheckedAt: at })

  it("closes the session of an account that isn't needed any more, with its sign-in kept, and leaves the others open", async () => {
    const store = fakeStore()
    const pool = poolWith(store)
    const teen = await signedInSession(pool, world.teen)
    const adult = await signedInSession(pool, world.adult)
    await pool.renew([world.adult])
    expect(cookieNames(store.saved.get(world.teen.id))).toContain('sid')
    expect(store.saves).toEqual([world.teen.id])
    expect(teen.page.isClosed()).toBe(true)
    expect(pool.get(world.teen.id)).toBeNull()
    expect(pool.get(world.adult.id)).toBe(adult)
    expect(adult.page.isClosed()).toBe(false)
    await expect(pool.open(world.teen.id)).rejects.toThrow('That test account is not part of this run.')
  })

  it('opens an account that was connected after the run began', async () => {
    const pool = poolWith(fakeStore(), '/login', [connected(world.teen, T1)])
    await expect(pool.open(world.adult.id)).rejects.toThrow('That test account is not part of this run.')
    await pool.renew([connected(world.adult, T2)])
    expect((await pool.open(world.adult.id)).account.id).toBe(world.adult.id)
  })

  it('opens an account a person connected again with its new sign-in, and never saves the old one over it', async () => {
    const store = fakeStore()
    const pool = poolWith(store, '/login', [connected(world.teen, T1)])
    const before = await signedInSession(pool, world.teen)
    pool.markUnusable(world.teen.id, 'the app signed it out')
    const newer = await signedInByAPerson(world.teen)
    store.replace(world.teen.id, newer)

    await pool.renew([connected(world.teen, T2)])
    expect(before.page.isClosed()).toBe(true)
    expect(store.saves).toEqual([])
    expect(pool.stateOf(world.teen.id)).toEqual({ loginFailures: 0, unusable: null })
    expect(pool.isSignedIn(world.teen.id)).toBe(false)

    await pool.open(world.teen.id)
    expect(sidOf(await pool.signInOf(world.teen.id))).toBe(sidOf(newer))
  })

  it('is the same when nobody can say whether its sign-in is a new one', async () => {
    const store = { ...fakeStore(), replacedSince: async () => null }
    const pool = poolWith(store, '/login', [connected(world.teen, T1)])
    const before = await signedInSession(pool, world.teen)
    await pool.renew([connected(world.teen, T2)])
    expect(before.page.isClosed()).toBe(true)
    expect(store.saves).toEqual([])
  })

  it("stays open when the run signed the account in itself, and keeps why it can't be used", async () => {
    const pool = poolWith(fakeStore(), '/login', [connected(world.teen, T1)])
    const session = await signedInSession(pool, world.teen)
    await pool.saveSignIns()
    pool.markUnusable(world.teen.id, 'a bot check showed')
    await pool.renew([connected(world.teen, T2)])
    expect(pool.get(world.teen.id)).toBe(session)
    expect(pool.isSignedIn(world.teen.id)).toBe(true)
    expect(pool.stateOf(world.teen.id).unusable).toBe('a bot check showed')
  })

  it("remembers why an account can't be used while it is left out, until a person connects it again", async () => {
    const store = fakeStore()
    const pool = poolWith(store, '/login', [connected(world.teen, T1), world.adult])
    await pool.open(world.teen.id)
    pool.markUnusable(world.teen.id, 'the app signed it out')
    await pool.renew([world.adult])
    await pool.renew([connected(world.teen, T1)])
    expect(pool.stateOf(world.teen.id).unusable).toBe('the app signed it out')
    await pool.renew([world.adult])
    store.replace(world.teen.id, await signedInByAPerson(world.teen))
    await pool.renew([connected(world.teen, T2)])
    expect(pool.stateOf(world.teen.id).unusable).toBeNull()
  })

  it('waits for a session that is still opening, so that none is left behind', async () => {
    const pool = poolWith(fakeStore())
    const opening = pool.open(world.teen.id)
    await pool.renew([world.adult])
    expect((await opening).page.isClosed()).toBe(true)
    expect(world.browser.contexts()).toEqual([])
  })
})

describe('the size of the window', () => {
  it('is as tall as the run asks for, so that a picture shows more of a long page', async () => {
    const session = await poolWith(fakeStore(), '/login', [world.teen], { windowHeight: 2_000 }).open(world.teen.id)
    expect(session.page.viewportSize()).toEqual({ width: 1_280, height: 2_000 })
  })

  it("is the browser's own when the run doesn't ask", async () => {
    const session = await poolWith(fakeStore(), '/login', [world.teen]).open(world.teen.id)
    expect(session.page.viewportSize()).toEqual({ width: 1_280, height: 720 })
  })
})

describe('what an app keeps in the browser besides cookies', () => {
  const pageText = async (session: AppSession): Promise<string> => (await session.read()).text

  /** Run 1: the app's page stores its device token, and the run ends with the account signed in. */
  async function rememberDevice(store: SavedSignInStore): Promise<AppSession> {
    const first = poolWith(store, '/device')
    const session = await first.open(world.teen.id)
    expect(await pageText(session)).toContain('Local storage: nothing')
    expect(await pageText(session)).toContain('Browser database: nothing')
    await session.page.getByRole('button', { name: 'Remember this device' }).click()
    await session.page.getByRole('button', { name: 'Remembered', exact: true }).waitFor()
    first.noteSignedIn(world.teen.id, true)
    return session
  }

  it.each(['Local storage: token-local', 'Browser database: token-database'])('is there when the next run opens its first page (%s)', async (expected) => {
    const store = fakeStore()
    await rememberDevice(store)
    await pools[0].closeAll()
    const session = await poolWith(store, '/device').open(world.teen.id)
    expect(await pageText(session)).toContain(expected)
  })

  it("a browser database that can't be put back doesn't cost the cookies and local storage", async () => {
    const store = fakeStore()
    const session = await rememberDevice(store)
    await session.page.context().addCookies([{ name: 'device', value: 'c-1', url: world.social.url }])
    // The browser gives a record under the key 0 back without its key, and then can't store it again.
    await session.page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const opening = indexedDB.open('auth', 1)
          opening.onerror = () => reject(new Error('open'))
          opening.onsuccess = () => {
            const put = opening.result.transaction('tokens', 'readwrite').objectStore('tokens').put('first', 0)
            put.onerror = () => reject(new Error('put'))
            put.onsuccess = () => {
              opening.result.close()
              resolve()
            }
          }
        }),
    )
    await pools[0].closeAll()
    const next = await poolWith(store, '/device').open(world.teen.id)
    expect(await pageText(next)).toContain('Local storage: token-local')
    expect((await next.page.context().cookies()).map((c) => c.name)).toContain('device')
  })
})

describe('reading the sign-in of an open session', () => {
  it("leaves out browser databases that don't answer in time, and keeps the rest", async () => {
    const session = await poolWith(fakeStore(), '/device').open(world.teen.id)
    // A page that keeps its database open while it is being deleted holds up everyone who opens it after that.
    await session.page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          localStorage.setItem('device', 'token-local')
          const opening = indexedDB.open('held', 1)
          opening.onsuccess = () => {
            const deleting = indexedDB.deleteDatabase('held')
            deleting.onblocked = () => resolve()
          }
        }),
    )
    const signIn = await takeSignIn(session.page.context(), 500)
    expect(signIn.origins).toEqual([{ origin: world.social.url, localStorage: [{ name: 'device', value: 'token-local' }] }])
  })

  it("gives what is the app's, and nothing of other sites", async () => {
    const pool = poolWith(fakeStore())
    const session = await signedInSession(pool, world.teen)
    await session.page.context().addCookies([{ name: 'track', value: '1', domain: '.ads.example', path: '/' }])
    expect(cookieNames(await pool.signInOf(world.teen.id))).toEqual(['sid'])
  })

  it('gives nothing for an account that is not open, or whose browser is gone', async () => {
    const pool = poolWith(fakeStore())
    await signedInSession(pool, world.teen)
    expect(await pool.signInOf(world.adult.id)).toBeNull()
    world.abort.abort()
    expect(await pool.signInOf(world.teen.id)).toBeNull()
  })
})
