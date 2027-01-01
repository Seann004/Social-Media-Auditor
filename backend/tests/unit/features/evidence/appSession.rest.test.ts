import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createSessionPool, type AppSession, type AppSessionPool } from '../../../../src/features/evidence/appSession.js'
import type { SavedSignIn } from '../../../../src/features/evidence/appSignIn.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'

/** An app's page is the largest thing a run holds in memory: resting closes it, and the account stays signed in. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS })

let world: AppWorld
let pool: AppSessionPool
let saves: string[]

beforeEach(async () => {
  world = await startAppWorld()
  saves = []
  pool = createSessionPool({
    browser: world.browser,
    baseGuard: world.baseGuard,
    app: world.app,
    accounts: [world.teen, world.adult],
    secretKey: world.secretKey,
    signal: world.abort.signal,
    aborted: world.aborted,
    signIns: {
      load: async (): Promise<SavedSignIn | null> => null,
      save: async (id) => {
        saves = [...saves, id]
        return true
      },
    },
  })
})

afterEach(async () => {
  await pool.closeAll()
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

async function signedIn(): Promise<AppSession> {
  const session = await pool.open(world.teen.id)
  const view = await session.read()
  const refOf = (name: string): string => view.elements.find((el) => el.name === name)!.ref
  const account = world.teen.label
  await session.execute({ type: 'fill_credential', ref: refOf('Username'), account, field: 'login' })
  await session.execute({ type: 'fill_credential', ref: refOf('Password'), account, field: 'password' })
  await session.execute({ type: 'click', ref: refOf('Sign in') })
  pool.noteSignedIn(world.teen.id, true)
  return session
}

async function showsMessages(session: AppSession): Promise<boolean> {
  await session.gotoInApp(`${world.social.url}/home`)
  return (await session.read()).elements.some((el) => el.role === 'link' && el.name === 'Messages')
}

describe('memory while the app is open', () => {
  it('has the browser give back what the page let go of, after every action', async () => {
    const session = await signedIn()
    await session.gotoInApp(`${world.social.url}/settings`)
    const view = await session.read()
    await session.page.evaluate(() => void Object.assign(globalThis, { dropped: new WeakRef(new Array(100_000).fill('x')) }))
    const isGone = () => session.page.evaluate(() => (globalThis as unknown as { dropped: WeakRef<object> }).dropped.deref() === undefined)
    await session.execute({ type: 'toggle', ref: view.elements.find((el) => el.name === 'Show activity status')!.ref })
    expect(await isGone()).toBe(true)
  })

  it('tries again after the next action when the browser could not do it once', async () => {
    const session = await signedIn()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await pool.rest()
    const connect = vi.spyOn(session.page.context(), 'newCDPSession').mockRejectedValueOnce(new Error('not now'))
    const again = await pool.open(world.teen.id)
    await again.gotoInApp(`${world.social.url}/settings`)
    const failed = connect.mock.calls.length
    await again.gotoInApp(`${world.social.url}/home`)
    expect(connect.mock.calls.length).toBeGreaterThan(failed)
  })

  it('goes on with the check when the browser never answers', async () => {
    const session = await signedIn()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await pool.rest()
    vi.spyOn(session.page.context(), 'newCDPSession').mockReturnValue(new Promise(() => undefined))
    const again = await pool.open(world.teen.id)
    expect((await again.gotoInApp(`${world.social.url}/settings`)).blockedReason).toBeNull()
  })
})

describe('resting the app', () => {
  it('closes the page of every open account, and gives no session for it meanwhile', async () => {
    const session = await signedIn()
    const context = session.page.context()
    await pool.rest()
    expect(session.page.isClosed()).toBe(true)
    expect(context.pages()).toHaveLength(0)
    expect(pool.get(world.teen.id)).toBeNull()
  })

  it('keeps the account signed in: it opens again with no new login', async () => {
    await signedIn()
    await pool.rest()
    const again = await pool.open(world.teen.id)
    expect(pool.get(world.teen.id)).toBe(again)
    expect(await showsMessages(again)).toBe(true)
    expect(world.social.state().loginAttempts).toHaveLength(1)
  })

  it('still hides what was typed to sign in, in the text and the address', async () => {
    await signedIn()
    const name = world.teen.loginName
    await pool.rest()
    const again = await pool.open(world.teen.id)
    await again.page.evaluate((shown) => {
      document.body.innerHTML = `<main><p>You are signed in as ${shown} on this device.</p></main>`
      history.replaceState(null, '', `/settings?user=${shown}`)
    }, name)
    const text = JSON.stringify(await again.read())
    expect(text).toContain('You are signed in as')
    expect(text).not.toContain(name)
    expect(again.currentUrl()).not.toContain(name)
  })

  it('does not read the sign-in of a resting account again, which would open a page for it', async () => {
    const context = (await signedIn()).page.context()
    await pool.rest()
    const read = vi.spyOn(context, 'storageState')
    expect([...(await pool.saveSignIns())]).toEqual([world.teen.id])
    await pool.closeAll()
    expect(read).not.toHaveBeenCalled()
  })

  it('opened twice at once after a rest, it is one page', async () => {
    const session = await signedIn()
    const context = session.page.context()
    await pool.rest()
    const [a, b] = await Promise.all([pool.open(world.teen.id), pool.open(world.teen.id)])
    expect(a).toBe(b)
    expect(context.pages()).toHaveLength(1)
  })

  it('reopened gives a resting account its page back, and nothing for one this run never opened', async () => {
    const session = await signedIn()
    expect(await pool.reopened(world.teen.id)).toBe(session)
    await pool.rest()
    expect((await pool.reopened(world.teen.id))?.page.isClosed()).toBe(false)
    expect(await pool.reopened(world.adult.id)).toBeNull()
  })

  it('saves the sign-in of a resting account, and closes its context with the others', async () => {
    const session = await signedIn()
    const context = session.page.context()
    await pool.rest()
    expect(saves).toEqual([world.teen.id])
    expect([...(await pool.saveSignIns())]).toEqual([world.teen.id])
    const closed = vi.fn()
    context.on('close', closed)
    await pool.closeAll()
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('resting twice, and resetting while it rests, does nothing more', async () => {
    await signedIn()
    await pool.rest()
    await pool.rest()
    await pool.resetAll()
    expect(pool.get(world.teen.id)).toBeNull()
    expect(await showsMessages(await pool.open(world.teen.id))).toBe(true)
  })

  it('an account that could not be opened again can be tried once more', async () => {
    const context = (await signedIn()).page.context()
    await pool.rest()
    vi.spyOn(context, 'newPage').mockRejectedValueOnce(new Error('no page'))
    await expect(pool.open(world.teen.id)).rejects.toThrow()
    expect(await showsMessages(await pool.open(world.teen.id))).toBe(true)
  })
})
