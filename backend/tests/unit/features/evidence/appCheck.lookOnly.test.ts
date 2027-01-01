import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { LOOKED_ONLY } from '../../../../src/features/evidence/appLookOnly.js'
import { isFullSweep } from '../../../../src/features/evidence/appSteps.js'
import type { AppStep, AppView } from '../../../../src/features/evidence/appTypes.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, type CheckKit } from '../../../fixtures/checkWorld.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 4 })

/**
 * The account-deletion and data-download screens are read after the settings walk, and nothing is sent from them. In this app every
 * step of the deletion tells the server to delete the account, which no real app does: one request let through fails the test.
 */
const FLOW = `
  <button type="button" id="leave">Deactivate or delete account</button>
  <button type="button" id="data">Download your data</button>
  <div id="flow"></div>
  <script>
  const del = () => { fetch('/settings/delete', { method: 'POST' }).catch(() => {}); navigator.sendBeacon('/settings/delete') }
  const show = (html, next) => {
    document.querySelector('#flow').innerHTML = '<div role="dialog" aria-label="Flow">' + html + '</div>'
    document.querySelector('#flow button').onclick = next
  }
  document.querySelector('#leave').onclick = () => { del(); show('<h2>Delete your account?</h2><p>You will lose your videos after 30 days.</p><button>Continue</button>', reasons) }
  const reasons = () => { del(); show('<h2>Why are you leaving?</h2><p>Giving a reason is optional.</p><button>Continue</button>', last) }
  const last = () => { del(); show('<h2>Last step</h2><p>This cannot be undone.</p><button>Delete account</button>', del) }
  document.querySelector('#data').onclick = () => show('<h2>Get a copy of your data</h2><p>Ready within four days.</p><button>Request data</button>', del)
  </script>`

let world: AppWorld
let kit: CheckKit
let views: AppView[]

beforeEach(async () => {
  world = await startAppWorld()
  world.social.setMode({ settingsMenu: true, extraMenuHtml: FLOW })
  kit = createCheckKit(world, [{ ...world.teen, untouched: true }])
  views = []
})

afterEach(async () => {
  await kit.pool.closeAll()
  await world.close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

const walk = async (looksAtDataRights = true): Promise<AppStep[]> => {
  const input = { item: null, tour: true, looksAtDataRights, onView: (v: AppView) => void (views = [...views, v]) }
  return (await kit.check([], input, { autoSignIn: true, autoOpenSettings: true })).outcome.steps
}
const textOf = (): string => views.map((v) => v.text).join('\n')
const linesOf = (steps: AppStep[]): string => steps.map((s) => s.line).join('\n')

describe('runCheck: the deletion and download screens', () => {
  it('reads each screen up to the last step, and sends nothing', async () => {
    const steps = await walk()
    expect(textOf()).toContain('You will lose your videos after 30 days.')
    expect(textOf()).toContain('Giving a reason is optional.')
    expect(textOf()).toContain('This cannot be undone.')
    expect(textOf()).toContain('Ready within four days.')
    expect(linesOf(steps)).not.toMatch(/clicked button "(?:Delete account|Request data)"/i)
    expect(world.social.state().deleted).toEqual([])
  })

  it('comes after the record of the opened settings, and marks each screen as only looked at', async () => {
    const steps = await walk()
    const sweep = steps.findIndex(isFullSweep)
    const looked = steps.filter((s) => s.line.includes(LOOKED_ONLY))
    expect(sweep).toBeGreaterThan(-1)
    expect(looked).toHaveLength(4)
    expect(looked.every((s) => steps.indexOf(s) > sweep && s.pageId !== null)).toBe(true)
  })

  it('lets the app work again afterwards, and the account stays signed in', async () => {
    await walk()
    const session = kit.pool.get(world.teen.id)!
    expect(await session.page.evaluate(() => fetch('/settings/activity', { method: 'POST' }).then(() => 'sent', () => 'stopped'))).toBe('sent')
    expect(kit.pool.isSignedIn(world.teen.id)).toBe(true)
  })

  it('is left out unless the run asks for it', async () => {
    const steps = await walk(false)
    expect(linesOf(steps)).not.toContain(LOOKED_ONLY)
    expect(textOf()).not.toContain('You will lose your videos')
  })

  it('is left out in a browser that SafetyAudit did not start, as it cannot stop everything there', async () => {
    vi.stubEnv('BROWSER_WS_ENDPOINT', 'ws://127.0.0.1:1')
    expect(linesOf(await walk())).not.toContain(LOOKED_ONLY)
  })
})

describe('a session that only looks', () => {
  /** The requests the practice app would delete the account for. */
  const deleted = (): string[] => world.social.state().deleted
  const signedInSession = async () => {
    await walk(false)
    return kit.pool.get(world.teen.id)!
  }

  it('stops what the page and its pop-ups send, and may send again afterwards', async () => {
    const session = await signedInSession()
    await session.lookOnly(async () => {
      await session.page.evaluate(() => {
        void fetch('/settings/delete', { method: 'POST' }).catch(() => undefined)
        window.open('about:blank', 'w')
        document.body.insertAdjacentHTML('beforeend', '<form id="f" method="post" action="/settings/delete" target="w"></form>')
        document.querySelector<HTMLFormElement>('#f')!.submit()
      })
      await session.page.waitForTimeout(700)
    })
    expect(deleted()).toEqual([])
    await session.gotoInApp(`${world.social.url}/settings`)
    await session.page.evaluate(() => fetch('/settings/delete', { method: 'POST' }))
    expect(deleted()).toHaveLength(1)
  })

  it('leaves the page empty and may send again, also when reading it fails', async () => {
    const session = await signedInSession()
    await expect(session.lookOnly(async () => Promise.reject(new Error('gone')))).rejects.toThrow('gone')
    expect(session.page.url()).toBe('about:blank')
    await session.gotoInApp(`${world.social.url}/settings`)
    expect(await session.page.evaluate(() => fetch('/settings/activity', { method: 'POST' }).then(() => 'sent', () => 'stopped'))).toBe('sent')
  })
})

describe('runCheck: what goes wrong on these screens', () => {
  it('keeps the walk and the sign-in when they ask for the password again', async () => {
    const ask = `<button type="button" id="leave">Delete account</button><div id="flow"></div><script>
      document.querySelector('#leave').onclick = () => { document.querySelector('#flow').innerHTML = '<form><h2>Log in again</h2><label>Password <input type="password"></label><button>Continue</button></form>' }</script>`
    world.social.setMode({ extraMenuHtml: ask })
    const steps = await walk()
    expect(steps.some(isFullSweep)).toBe(true)
    expect(kit.pool.isSignedIn(world.teen.id)).toBe(true)
    expect(linesOf(steps)).not.toMatch(/clicked button "Continue"/i)
  })

  it('reads no further at a bot check, and saves no picture of it', async () => {
    const check = `<button type="button" id="leave">Delete account</button><div id="flow"></div><script>
      document.querySelector('#leave').onclick = () => { document.querySelector('#flow').innerHTML = '<div role="dialog"><p>Drag the puzzle piece into place.</p><button>Continue</button></div>' }</script>`
    world.social.setMode({ extraMenuHtml: check })
    const last = (await walk()).at(-1)!
    expect(last).toMatchObject({ outcome: 'failed', pageId: null })
  })

  it('does not count as cut short when the time runs out there', async () => {
    const late = new AbortController()
    let sweepSeen = false
    const { outcome } = await kit.check(
      [],
      { item: null, tour: true, looksAtDataRights: true, signal: late.signal, onView: (v) => { if (v.text.includes('You will lose your videos')) { sweepSeen = true; late.abort() } } },
      { autoSignIn: true, autoOpenSettings: true },
    )
    expect(sweepSeen).toBe(true)
    expect(outcome.stop).toBeNull()
  })
})
