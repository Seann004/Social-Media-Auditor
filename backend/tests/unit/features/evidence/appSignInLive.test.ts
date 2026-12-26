import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createSessionPool } from '../../../../src/features/evidence/appSession.js'
import { createSignInStore } from '../../../../src/features/evidence/appSignIn.js'
import {
  closeAllSignInWindows,
  openSignInWindow,
  SignInWindowBusyError,
  signInWindowOf,
  signInWindowOfProject,
  type SignInWindow,
} from '../../../../src/features/evidence/appSignInLive.js'
import { startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import type { AppRepository } from '../../../../src/features/evidence/appRepository.js'

const PROJECT = 'p-sign-in'
let world: AppWorld
let appRepo: AppRepository

beforeEach(async () => {
  world = await startAppWorld()
  appRepo = createMemoryAppRepository()
  await appRepo.addTestAccount({ ...world.teen, projectId: PROJECT })
})
afterEach(async () => {
  await closeAllSignInWindows()
  await world.close()
})
afterAll(async () => {
  await closeBrowser()
})

const storeOf = () => createSignInStore({ repo: appRepo, key: world.secretKey, projectId: PROJECT, app: world.app })

const open = (idleMs?: number): Promise<SignInWindow> =>
  openSignInWindow({
    projectId: PROJECT,
    account: world.teen,
    app: world.app,
    browser: world.browser,
    baseGuard: world.baseGuard,
    secretKey: world.secretKey,
    signIns: storeOf(),
    idleMs,
  })

/** The auditor's part: clicks into each box and types, then presses Sign in, all as live inputs. */
async function signInByHand(window: SignInWindow): Promise<void> {
  const page = window.page()
  const centre = async (selector: string) => {
    const box = (await page.locator(selector).first().boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  await window.input({ kind: 'click', ...(await centre('input[name="username"], input[type="text"]')) })
  await window.input({ kind: 'keys', text: world.teen.loginName })
  await window.input({ kind: 'click', ...(await centre('input[type="password"]')) })
  await window.input({ kind: 'keys', text: TEEN_PASSWORD })
  await window.input({ kind: 'keys', key: 'Enter' })
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: TEST_TIMEOUT_MS })
}

/**
 * Whether a fresh run session for the teen is already signed in. The app's address is its /login page, which shows the
 * form either way; /home links to Messages only for a signed-in account.
 */
async function freshSessionSignedIn(): Promise<boolean> {
  const abort = new AbortController()
  const pool = createSessionPool({
    browser: world.browser,
    baseGuard: world.baseGuard,
    app: world.app,
    accounts: [world.teen, world.adult],
    secretKey: world.secretKey,
    signal: abort.signal,
    aborted: new Promise(() => undefined),
    signIns: storeOf(),
  })
  try {
    const session = await pool.open(world.teen.id)
    await session.gotoInApp(`${world.social.url}/home`)
    const view = await session.read()
    return view.elements.some((e) => e.role === 'link' && e.name === 'Messages')
  } finally {
    await pool.closeAll()
  }
}

describe('the sign-in window', () => {
  it("opens on the app and gives a picture of its page", async () => {
    const window = await open()
    const picture = await window.picture()
    expect(picture?.jpeg.length).toBeGreaterThan(0)
    expect(await window.page().locator('input[type="password"]').count()).toBeGreaterThan(0)
    expect(signInWindowOfProject(PROJECT)?.id).toBe(window.id)
  })

  it('clicks and typed keys reach the page, and Done saves the sign-in for the next run', async () => {
    const window = await open()
    await signInByHand(window)
    await window.done()
    expect(signInWindowOf(window.id)).toBeNull()
    expect(await appRepo.getSavedSignIn(world.teen.id)).not.toBeNull()
    expect(await freshSessionSignedIn()).toBe(true)
  })

  it('Cancel closes the window and saves nothing', async () => {
    const window = await open()
    await signInByHand(window)
    await window.cancel()
    expect(signInWindowOf(window.id)).toBeNull()
    expect(await appRepo.getSavedSignIn(world.teen.id)).toBeNull()
    expect(await freshSessionSignedIn()).toBe(false)
  })

  it('a window left idle closes by itself and saves nothing', async () => {
    const window = await open(200)
    await signInByHand(window)
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    expect(signInWindowOf(window.id)).toBeNull()
    expect(signInWindowOfProject(PROJECT)).toBeNull()
    expect(await appRepo.getSavedSignIn(world.teen.id)).toBeNull()
  })

  it('Done on a window that was never signed in still closes, and the next run is signed out', async () => {
    const window = await open()
    await window.done()
    expect(signInWindowOfProject(PROJECT)).toBeNull()
    expect(await freshSessionSignedIn()).toBe(false)
  })

  it('a second window on the same project is refused while one is open', async () => {
    await open()
    await expect(open()).rejects.toBeInstanceOf(SignInWindowBusyError)
  })
})
