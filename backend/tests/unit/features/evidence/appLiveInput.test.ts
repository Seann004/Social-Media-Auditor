import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createSessionPool, type AppSession, type AppSessionPool } from '../../../../src/features/evidence/appSession.js'
import { liveClick, liveDrag, liveKeys } from '../../../../src/features/evidence/appLiveInput.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { pixelsAt } from '../../../fixtures/checkWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** A person's input in the live view, replayed on the run's page. The fake checks stand in for real ones. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 2 })

let world: AppWorld
let pool: AppSessionPool

beforeEach(async () => {
  world = await startAppWorld()
  pool = createSessionPool({
    browser: world.browser,
    baseGuard: world.baseGuard,
    app: world.app,
    accounts: [world.teen],
    secretKey: world.secretKey,
    signal: world.abort.signal,
    aborted: world.aborted,
  })
})

afterEach(async () => {
  await pool.closeAll()
  await world.close()
})

afterAll(async () => {
  await closeBrowser()
})

async function at(path: string): Promise<AppSession> {
  const session = await pool.open(world.teen.id)
  await session.gotoInApp(`${world.social.url}${path}`)
  return session
}

/** A drag from the knob's centre 280 px to the right, in 10 steps 40 ms apart, as the live view records it. */
async function dragPath(session: AppSession) {
  const box = (await session.page.locator('#knob').boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  return Array.from({ length: 11 }, (_, i) => ({ x: x + i * 28, y, t: i * 40 }))
}

describe('replaying a person’s input on the run’s page', () => {
  it('a drag along the slider clears the puzzle', async () => {
    const session = await at('/puzzle')
    await liveDrag(session.page, await dragPath(session))
    await expect.poll(() => session.page.title()).toBe('Feed')
  })

  it('a click on the code field, a typed code and Enter clear the code check', async () => {
    const session = await at('/code-check')
    const box = (await session.page.locator('#code').boundingBox())!
    await liveClick(session.page, box.x + 5, box.y + box.height / 2)
    await liveKeys(session.page, { text: '123456' })
    await liveKeys(session.page, { key: 'Enter' })
    await expect.poll(() => session.page.title()).toBe('Feed')
  })
})

describe('the live picture', () => {
  it('is a JPEG of the page size', async () => {
    const session = await at('/puzzle')
    const picture = await session.livePicture()
    expect(picture).not.toBeNull()
    expect(picture!.jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
    expect({ width: picture!.width, height: picture!.height }).toEqual(session.page.viewportSize())
  })

  it('shows a typed password as black', async () => {
    const session = await at('/login')
    const field = session.page.locator('input[type=password]').first()
    await field.fill('Visible-Secret-1')
    const box = (await field.boundingBox())!
    const picture = (await session.livePicture())!
    const [[r, g, b]] = await pixelsAt(world.browser, picture.jpeg, [{ x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }])
    expect(Math.max(r, g, b)).toBeLessThan(40)
  })

  it('never unmasks a step screenshot taken while live pictures are being taken', async () => {
    const session = await at('/login')
    const field = session.page.locator('input[type=password]').first()
    await field.fill('Visible-Secret-1')
    const box = (await field.boundingBox())!
    const middle = [{ x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }]
    for (let round = 0; round < 6; round += 1) {
      const [shot] = await Promise.all([session.screenshot(), session.livePicture(), session.livePicture(), session.livePicture()])
      const [[r, g, b]] = await pixelsAt(world.browser, shot!, middle)
      expect(Math.max(r, g, b)).toBeLessThan(40)
    }
  })

  it('leaves the page working: the slider still clears after a picture', async () => {
    const session = await at('/puzzle')
    await session.livePicture()
    await liveDrag(session.page, await dragPath(session))
    await expect.poll(() => session.page.title()).toBe('Feed')
  })
})
