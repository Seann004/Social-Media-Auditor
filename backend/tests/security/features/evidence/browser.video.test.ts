import type { Browser } from 'playwright'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { html, startPageServer, TEST_TIMEOUT_MS, type PageServer } from '../../../fixtures/pages.js'
import { closeBrowser, createGuardedContext, getBrowser, gotoGuarded, type GuardedContext } from '../../../../src/features/evidence/browser.js'
import { createUrlGuard } from '../../../../src/features/evidence/urlGuard.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS })

/** A video made on the page itself, as an app does that fetches its video in pieces: no request of it can be recognised. */
const video = (attribute: string, start: string): string => `<canvas id="c" width="64" height="64"></canvas><video id="v" muted ${attribute}></video>
<script>
  const c = document.getElementById('c'), v = document.getElementById('v')
  window.starts = 0
  v.addEventListener('play', () => { window.starts += 1 })
  setInterval(() => c.getContext('2d').fillRect(0, 0, Math.random() * 64, 64), 50)
  v.srcObject = c.captureStream(20)
  ${start}
</script>`

let browser: Browser
let server: PageServer
let opened: GuardedContext | null = null

beforeAll(async () => {
  browser = await getBrowser()
})

afterAll(async () => {
  await closeBrowser()
})

beforeEach(async () => {
  server = await startPageServer({
    '/pressed': html('Pressed', video('', 'v.play().catch(() => undefined)')),
    '/by-itself': html('By itself', video('autoplay', '')),
  })
})

afterEach(async () => {
  await opened?.context.close()
  opened = null
  await server.close()
})

describe('a video on a page', () => {
  it.each(['/pressed', '/by-itself'])('does not keep playing, however it was started (%s)', async (path) => {
    const guard = createUrlGuard({ allowedPrivateHosts: [new URL(server.url).host] })
    opened = await createGuardedContext(browser, guard, { followPageRedirects: true })
    const page = await opened.context.newPage()
    await gotoGuarded(page, `${server.url}${path}`, guard, 10_000)
    await page.waitForFunction('window.starts > 0')
    await page.waitForTimeout(300)
    expect(await page.evaluate("document.getElementById('v').paused")).toBe(true)
  })
})
