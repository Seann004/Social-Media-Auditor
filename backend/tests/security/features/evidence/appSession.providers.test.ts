import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createSessionPool, type AppSessionPool } from '../../../../src/features/evidence/appSession.js'
import { openSignInWindow } from '../../../../src/features/evidence/appSignInLive.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/**
 * A run's sessions share one switch for bot-check providers: while the run waits at a check, a puzzle frame from
 * a provider may load in every test account's session; before and after, it is refused. The provider here is a
 * local server standing in for one (a test may not reach a real provider).
 */
let provider: Server
let providerUrl: string
let requests = 0
let world: AppWorld
let pool: AppSessionPool

beforeEach(async () => {
  requests = 0
  provider = createServer((req, res) => {
    requests += 1
    res.writeHead(200, { 'content-type': 'text/html' }).end('<p>puzzle</p>')
  })
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', () => resolve()))
  const { port } = provider.address() as AddressInfo
  providerUrl = `http://127.0.0.1:${port}/captcha/frame`
  world = await startAppWorld({ extraPrivateHosts: [`127.0.0.1:${port}`] })
  pool = createSessionPool({
    browser: world.browser,
    baseGuard: world.baseGuard,
    app: world.app,
    accounts: [world.teen, world.adult],
    secretKey: world.secretKey,
    signal: world.abort.signal,
    aborted: world.aborted,
    captchaProvider: (url) => url.startsWith(providerUrl),
  })
})

afterEach(async () => {
  await pool.closeAll()
  await world.close()
  await new Promise((resolve) => provider.close(resolve))
})

afterAll(async () => {
  await closeBrowser()
})

async function loadFramedCheck(accountId: string): Promise<void> {
  const session = await pool.open(accountId)
  await session.gotoInApp(`${world.social.url}/framed-check?src=${encodeURIComponent(providerUrl)}`)
  await session.page.waitForTimeout(500)
}

describe('session pool: bot-check providers while a run waits', () => {
  it(
    'refuses the provider frame before the wait, loads it during, and refuses it again after',
    async () => {
      await loadFramedCheck(world.teen.id)
      expect(requests).toBe(0)

      pool.allowCaptchaProviders(true)
      await loadFramedCheck(world.teen.id)
      expect(requests).toBe(1)

      pool.allowCaptchaProviders(false)
      await loadFramedCheck(world.teen.id)
      expect(requests).toBe(1)
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'one switch covers every test account session of the run',
    async () => {
      pool.allowCaptchaProviders(true)
      await loadFramedCheck(world.teen.id)
      await loadFramedCheck(world.adult.id)
      expect(requests).toBe(2)
    },
    TEST_TIMEOUT_MS,
  )
})

describe('a sign-in window: a person is at it the whole time', () => {
  it(
    'loads the puzzle an app shows in a frame, so that the person can solve it',
    async () => {
      const window = await openSignInWindow({
        projectId: 'p-window',
        account: world.teen,
        app: { ...world.app, appUrl: `${world.social.url}/framed-check?src=${encodeURIComponent(providerUrl)}` },
        browser: world.browser,
        baseGuard: world.baseGuard,
        secretKey: world.secretKey,
        signIns: { load: async () => null, save: async () => true },
        confirm: async () => ({ state: 'signed_out', note: null, signIn: null }),
        onConnected: async () => undefined,
        captchaProvider: (url) => url.startsWith(providerUrl),
      })
      try {
        await window.page().waitForTimeout(500)
        expect(requests).toBe(1)
      } finally {
        await window.cancel()
      }
    },
    TEST_TIMEOUT_MS,
  )
})
