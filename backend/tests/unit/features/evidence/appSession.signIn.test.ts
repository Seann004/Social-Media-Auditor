import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createSessionPool, type AppSession, type AppSessionPool } from '../../../../src/features/evidence/appSession.js'
import type { SavedCookie, SavedSignInStore } from '../../../../src/features/evidence/appSignIn.js'
import type { AppElement, AppView } from '../../../../src/features/evidence/appTypes.js'

/** Each test account keeps its own sign-in between runs: saved when the run's sessions close, loaded when the next run opens them. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS })

interface FakeStore extends SavedSignInStore {
  saved: ReadonlyMap<string, SavedCookie[]>
  loads: string[]
}

function fakeStore(failLoad = false): FakeStore {
  const store: FakeStore = {
    saved: new Map(),
    loads: [],
    async load(accountId) {
      store.loads = [...store.loads, accountId]
      if (failLoad) return null
      return store.saved.get(accountId) ?? null
    },
    async save(accountId, cookies) {
      store.saved = new Map(store.saved).set(accountId, [...cookies])
    },
  }
  return store
}

let world: AppWorld
let pools: AppSessionPool[] = []

function poolWith(signIns?: SavedSignInStore): AppSessionPool {
  const pool = createSessionPool({
    browser: world.browser,
    baseGuard: world.baseGuard,
    app: world.app,
    accounts: [world.teen, world.adult],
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

describe('saved sign-in per test account', () => {
  it("saves the account's sign-in when the run's sessions close", async () => {
    const store = fakeStore()
    const pool = poolWith(store)
    await signIn(await pool.open(world.teen.id))
    await pool.closeAll()
    const cookies = store.saved.get(world.teen.id) ?? []
    expect(cookies.map((c) => c.name)).toContain('sid')
  })

  it('opens the account already signed in next run, with no new login attempt', async () => {
    const store = fakeStore()
    const first = poolWith(store)
    await signIn(await first.open(world.teen.id))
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
    await signIn(await first.open(world.teen.id))
    await first.closeAll()

    const second = poolWith(store)
    const adult = await second.open(world.adult.id)
    expect(await isSignedIn(adult)).toBe(false)
    expect(store.loads).toContain(world.adult.id)
  })

  it('opens signed out, and can still sign in, when loading gives nothing', async () => {
    const store = fakeStore(true)
    const pool = poolWith(store)
    const session = await pool.open(world.teen.id)
    expect(await isSignedIn(session)).toBe(false)
    await signIn(session)
    expect(await isSignedIn(session)).toBe(true)
  })

  it('opens signed out when the store throws while loading', async () => {
    const store: SavedSignInStore = {
      load: () => Promise.reject(new Error('store down')),
      save: () => Promise.reject(new Error('store down')),
    }
    const pool = poolWith(store)
    const session = await pool.open(world.teen.id)
    expect(await isSignedIn(session)).toBe(false)
    await signIn(session)
    await expect(pool.closeAll()).resolves.toBeUndefined()
  })

  it('behaves as before with no store: each run signs in again', async () => {
    const first = poolWith()
    await signIn(await first.open(world.teen.id))
    await first.closeAll()
    const second = poolWith()
    expect(await isSignedIn(await second.open(world.teen.id))).toBe(false)
  })
})
