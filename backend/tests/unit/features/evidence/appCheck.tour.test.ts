import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { isFullSweep } from '../../../../src/features/evidence/appSteps.js'
import type { AppStep } from '../../../../src/features/evidence/appTypes.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, openPath, type CheckKit } from '../../../fixtures/checkWorld.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 4 })

let world: AppWorld
let kit: CheckKit

const SCREEN_TIME = '<a href="/settings/screen-time">Screen time</a>'
const RISKY = '<a href="/settings/logout">Log out</a> <a href="/settings/delete-account">Delete account</a>'
const FINISH = { type: 'finish', observations: 'Seen.', evidenceSteps: [] } as const
const TOUR = { autoSignIn: true, autoOpenSettings: true }

beforeEach(async () => {
  world = await startAppWorld()
  world.social.setMode({ settingsMenu: true, extraMenuHtml: `${SCREEN_TIME} ${RISKY}` })
  // The teen account is kept untouched: the tour only looks at it.
  kit = createCheckKit(world, [{ ...world.teen, untouched: true }, world.adult])
})

afterEach(async () => {
  await kit.pool.closeAll()
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

const sweepsOf = (steps: AppStep[]) => steps.filter(isFullSweep)
const linesOf = (steps: AppStep[]) => steps.map((s) => s.line).join('\n')

describe('runCheck: the settings tour at the start of a run', () => {
  it('records one full sweep for each test account, the untouched account first', async () => {
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, TOUR)
    const sweeps = sweepsOf(outcome.steps)
    expect(sweeps).toHaveLength(2)
    expect(sweeps[0].accountLabel).toBe('Teen 15')
    expect(sweeps[1].accountLabel).toBe('Adult 30')
  })

  it('opens a "More" menu when the start page has no settings link, and tours the settings its "General" entry leads to', async () => {
    world.social.setMode({ moreMenuHome: true })
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, TOUR)
    expect(sweepsOf(outcome.steps)).toHaveLength(2)
    for (const label of ['Teen 15', 'Adult 30']) {
      const mine = linesOf(outcome.steps.filter((s) => s.accountLabel === label))
      expect(mine).toMatch(/clicked button "More"/)
      expect(mine).toMatch(/opened \/settings\/privacy/)
    }
    expect(linesOf(outcome.steps)).not.toMatch(/opened \/studio/)
  })

  it('still opens the "More" menu when the start page shows only a family link, and tours the settings behind it', async () => {
    world.social.setMode({ moreMenuHome: true, familyLink: true })
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, TOUR)
    expect(sweepsOf(outcome.steps)).toHaveLength(2)
    for (const label of ['Teen 15', 'Adult 30']) {
      const mine = linesOf(outcome.steps.filter((s) => s.accountLabel === label))
      expect(mine).toMatch(/clicked button "More"/)
      expect(mine).toMatch(/opened \/settings\/privacy/)
    }
  })

  it('records no full sweep when only a family or safety page was found, and no settings section', async () => {
    world.social.setMode({ moreMenuHome: true, moreMenuWithoutSettings: true, familyLink: true })
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, TOUR)
    expect(linesOf(outcome.steps)).toMatch(/opened \/family/)
    expect(sweepsOf(outcome.steps)).toEqual([])
  })

  it('opens every harmless settings section on each account', async () => {
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, TOUR)
    for (const label of ['Teen 15', 'Adult 30']) {
      const mine = linesOf(outcome.steps.filter((s) => s.accountLabel === label))
      for (const section of ['privacy', 'notifications', 'contact', 'messaging', 'sharing', 'screen-time']) {
        expect(mine).toMatch(new RegExp(`opened /settings/${section}`))
      }
    }
  })

  it('goes past a page that covers the app, as one does in the evening, and tours the settings behind it', async () => {
    const open = kit.pool.open.bind(kit.pool)
    vi.spyOn(kit.pool, 'open').mockImplementation(async (id) => {
      const session = await open(id)
      await session.page.addInitScript(() => {
        addEventListener('DOMContentLoaded', () => {
          if (location.pathname !== '/home' || sessionStorage.getItem('rested') !== null) return
          const cover = document.createElement('div')
          cover.setAttribute('role', 'dialog')
          cover.setAttribute('aria-modal', 'true')
          cover.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000;color:#fff'
          cover.innerHTML = '<h2>Sleep hours</h2><button type="button">Return for now</button>'
          cover.querySelector('button')?.addEventListener('click', () => (sessionStorage.setItem('rested', '1'), cover.remove()))
          document.body.append(cover)
        })
      })
      return session
    })
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, TOUR)
    expect(linesOf(outcome.steps)).toMatch(/clicked button "Return for now"/)
    expect(sweepsOf(outcome.steps)).toHaveLength(2)
  })

  it('names "Log out" and "Delete account" as skipped and never opens them', async () => {
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, TOUR)
    const all = linesOf(outcome.steps)
    expect(all).not.toMatch(/opened \/settings\/logout/)
    expect(all).not.toMatch(/opened \/settings\/delete-account/)
    expect(sweepsOf(outcome.steps)).toHaveLength(2)
    for (const sweep of sweepsOf(outcome.steps)) {
      expect(sweep.line).toMatch(/skipped[^]*Log out/i)
      expect(sweep.line).toMatch(/skipped[^]*Delete account/i)
    }
  })

  it('switches, types or saves nothing in the tour', async () => {
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, TOUR)
    expect(outcome.changes).toEqual([])
    expect(await kit.appRepo.listChanges('run-1')).toEqual([])
    const kinds = new Set(outcome.steps.filter((s) => s.outcome === 'done').map((s) => s.action.type))
    expect(kinds.has('open_link')).toBe(true)
    for (const kind of kinds) expect(['switch_account', 'fill_credential', 'click', 'open_link', 'finish']).toContain(kind)
    expect(outcome.steps.some((s) => s.action.type === 'type' || s.action.type === 'toggle' || s.action.type === 'select')).toBe(false)
  })

  it('leaves the AI its full number of steps after the tour', async () => {
    const { agent, outcome } = await kit.check([openPath('/home'), FINISH, FINISH, FINISH], { tour: true }, { ...TOUR, maxSteps: 5 })
    expect(sweepsOf(outcome.steps)).toHaveLength(2)
    expect(agent.prompts[0]?.stepsLeft).toBe(5)
  })

  it('records no full sweep for an account whose sections go over the tour limit', async () => {
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, { ...TOUR, tourMaxSections: 2 })
    expect(linesOf(outcome.steps.filter((s) => s.accountLabel === 'Teen 15'))).toMatch(/opened \/settings\//)
    // The end-of-check backup may still finish the last account's sweep; the account toured before it stays without one.
    expect(sweepsOf(outcome.steps).map((s) => s.accountLabel)).not.toContain('Teen 15')
  })

  it('makes no tour when it is not asked for', async () => {
    const { outcome } = await kit.check([FINISH, FINISH], {}, TOUR)
    expect(sweepsOf(outcome.steps)).toHaveLength(0)
  })
})

describe('runCheck: the settings tour meeting a block page', () => {
  it('stops the tour of a locked account, records no sweep for it, and still tours the other one', async () => {
    world.social.setMode({ sectionBlock: { viewer: 'teen15', kind: 'locked' } })
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, TOUR)
    const sweeps = sweepsOf(outcome.steps)
    expect(sweeps.map((s) => s.accountLabel)).toEqual(['Adult 30'])
    expect(outcome.steps.some((s) => s.outcome === 'blocked' && s.accountLabel === 'Teen 15')).toBe(true)
  })

  it('waits for a person at a bot check in the tour, as a check does', async () => {
    world.social.setMode({ extraMenuHtml: `<a href="/settings/verify">Verify</a> ${RISKY}` })
    const { outcome } = await kit.check([FINISH, FINISH, FINISH], { tour: true }, { ...TOUR, blockWait: { maxMs: 300, pollMs: 100 } })
    expect(linesOf(outcome.steps)).toMatch(/Waiting for you/)
  })
})
