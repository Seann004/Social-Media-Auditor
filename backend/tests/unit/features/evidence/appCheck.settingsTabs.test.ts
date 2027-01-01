import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { isSettingsEntryLink, isSettingsPage } from '../../../../src/features/evidence/appSafetyNav.js'
import { isAiFinish, isFullSweep } from '../../../../src/features/evidence/appSteps.js'
import type { AppView } from '../../../../src/features/evidence/appTypes.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, on, openPath, signIn, type CheckKit } from '../../../fixtures/checkWorld.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: CheckKit

beforeEach(async () => {
  world = await startAppWorld()
  kit = createCheckKit(world, [world.teen, world.adult], { ...world.app, appUrl: `${world.social.url}/setting` })
})

afterEach(async () => {
  await kit.pool.closeAll()
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

const FINISH = { type: 'finish', observations: 'Seen.', evidenceSteps: [] } as const
const SWITCH = { type: 'switch_account', account: 'Teen 15' } as const
const lineText = (steps: { line: string }[]) => steps.map((s) => s.line).join('\n')
const count = (steps: { line: string }[], pattern: RegExp) => steps.filter((s) => pattern.test(s.line)).length

describe('runCheck: settings sections that are tabs on one page', () => {
  it('opens the unopened tabs of a one-page settings area by itself, and records the full sweep naming them', async () => {
    const { outcome } = await kit.check([SWITCH, openPath('/setting'), FINISH, FINISH, FINISH], {}, { autoOpenSettings: true })
    const all = lineText(outcome.steps)
    expect(all).toMatch(/clicked tab "Privacy"/)
    expect(all).toMatch(/clicked tab "Safety"/)
    // Account is selected when the page opens: it was seen, so it is not clicked.
    expect(all).not.toMatch(/clicked tab "Account"/)
    expect(all).not.toMatch(/clicked tab "Log out"/)
    const sweep = outcome.steps.filter(isFullSweep)
    expect(sweep).toHaveLength(1)
    expect(sweep[0].line).toMatch(/Opened:[^.]*Account/)
    expect(sweep[0].line).toMatch(/Opened:[^.]*Privacy/)
    expect(sweep[0].line).toMatch(/Opened:[^.]*Safety/)
    expect(sweep[0].line).toMatch(/Skipped[^]*Log out/)
    expect(isAiFinish(outcome.steps.at(-1)!)).toBe(true)
  })

  it('does not click again a tab the AI already clicked', async () => {
    const { outcome } = await kit.check([SWITCH, openPath('/setting'), on('tab', 'Privacy'), FINISH, FINISH, FINISH], {}, { autoOpenSettings: true })
    expect(count(outcome.steps, /clicked tab "Privacy"/)).toBe(1)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
  })

  it('opens the tabs when the AI runs out of steps, then records the full sweep', async () => {
    const { outcome } = await kit.check([SWITCH, openPath('/setting'), openPath('/deadend'), FINISH], {}, { autoOpenSettings: true, maxSteps: 2 })
    const all = lineText(outcome.steps)
    expect(all).toMatch(/clicked tab "Privacy"/)
    expect(all).toMatch(/clicked tab "Safety"/)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    expect(outcome.finished).toBe(false)
  })
})

describe('runCheck: the sweep record when the run runs out of tokens', () => {
  it('still records the full sweep SafetyAudit made before the token cap stopped the check (the live DM item)', async () => {
    const { outcome } = await kit.check([SWITCH, openPath('/setting'), FINISH, FINISH, FINISH], {}, { autoOpenSettings: true, tokenCap: 400 }, { tokensPerStep: 100 })
    expect(outcome.stop).toBe('tokens')
    expect(lineText(outcome.steps)).toMatch(/clicked tab "Safety"/)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
  })
})

describe('isSettingsPage', () => {
  const at = (path: string) => ({ url: `https://app.test${path}`, title: '', text: '', elements: [], frameUrls: [], hasPasswordField: false }) as AppView
  it('counts /setting as the settings area, and not a look-alike word', () => {
    expect(isSettingsPage(at('/setting'))).toBe(true)
    expect(isSettingsPage(at('/settings/privacy'))).toBe(true)
    expect(isSettingsPage(at('/settlement'))).toBe(false)
  })
})

describe('isSettingsEntryLink', () => {
  const home = { url: 'https://app.test/foryou', title: '', text: '', elements: [], frameUrls: [], hasPasswordField: false } as AppView
  const link = (name: string, href: string) => ({ ref: 'e1', role: 'link', name, tag: 'a', inputType: null, href, groupId: null, state: {}, contextText: '' })
  it('counts a link to the settings address, whatever its name, such as a menu entry "General"', () => {
    expect(isSettingsEntryLink(link('General', '/setting'), home)).toBe(true)
    expect(isSettingsEntryLink(link('Preferences', '/preferences/display'), home)).toBe(true)
  })
  it('does not count a privacy-policy or account page by its address alone', () => {
    expect(isSettingsEntryLink(link('Privacy Center', '/privacy/overview'), home)).toBe(false)
    expect(isSettingsEntryLink(link('Your account', '/account'), home)).toBe(false)
  })
  it('still counts a plain "Settings" link', () => {
    expect(isSettingsEntryLink(link('Settings', '/account'), home)).toBe(true)
  })
})

describe('runCheck: settings sections behind collapsed sections and pop-ups', () => {
  beforeEach(() => {
    world.social.setMode({ settingsLayout: 'collapsible' })
    kit = createCheckKit(world, [world.teen, world.adult], { ...world.app, appUrl: `${world.social.url}/settings` })
  })

  it('opens every collapsed section and pop-up of a settings page by itself, and records the full sweep naming them', async () => {
    const { outcome } = await kit.check([...signIn('Teen 15'), openPath('/settings'), FINISH, FINISH, FINISH], {}, { autoOpenSettings: true })
    const all = lineText(outcome.steps)
    expect(all).toMatch(/clicked button "Notifications"/)
    expect(all).toMatch(/clicked button "Contact and birthday"/)
    expect(all).toMatch(/clicked button "Messaging"/)
    const sweep = outcome.steps.filter(isFullSweep)
    expect(sweep).toHaveLength(1)
    expect(sweep[0].line).toMatch(/Opened:[^.]*Messaging/)
    expect(sweep[0].line).toMatch(/Opened:[^.]*Sharing/)
    // Opening the inbox would mark the account's messages as read: it is named as skipped.
    expect(all).not.toMatch(/clicked button "Inbox/)
    expect(sweep[0].line).toMatch(/skipped[^.]*Inbox 3 unread/i)
  })

  it('opens the section after a pop-up even though the pop-up covered the page', async () => {
    const { outcome } = await kit.check([...signIn('Teen 15'), openPath('/settings'), FINISH, FINISH, FINISH], {}, { autoOpenSettings: true })
    const sharing = outcome.steps.find((s) => /clicked button "Sharing"/.test(s.line))
    expect(sharing?.outcome).toBe('done')
  })

  it('carries the sections it opened to the next item of the run, which does not open them again and still records the full sweep', async () => {
    const first = await kit.check([...signIn('Teen 15'), openPath('/settings'), FINISH, FINISH, FINISH], {}, { autoOpenSettings: true })
    expect(first.outcome.sweptSettings.size).toBeGreaterThan(0)
    await kit.pool.closeAll()
    const second = await kit.check([...signIn('Teen 15'), openPath('/settings'), FINISH, FINISH, FINISH], { sweptSettings: first.outcome.sweptSettings }, { autoOpenSettings: true })
    const all = lineText(second.outcome.steps)
    expect(all).not.toMatch(/clicked button "Notifications"/)
    expect(all).not.toMatch(/clicked button "Messaging"/)
    expect(second.outcome.steps.filter(isFullSweep)).toHaveLength(1)
  })

  it('records the text a pop-up section shows once it is open', async () => {
    const { outcome } = await kit.check([...signIn('Teen 15'), openPath('/settings'), FINISH, FINISH, FINISH], {}, { autoOpenSettings: true })
    const afterPopup = outcome.steps.find((s) => /clicked button "Messaging"/.test(s.line))
    expect(afterPopup?.outcome).toBe('done')
    expect(afterPopup?.pageId).not.toBeNull()
  })
})

describe('runCheck: a tab under a menu that the walk opened itself', () => {
  it('opens the page again and then the tab, so that every section counts as opened', async () => {
    world.social.setMode({ settingsLayout: 'tabsUnderMenu' })
    kit = createCheckKit(world, [world.teen, world.adult], { ...world.app, appUrl: `${world.social.url}/settings` })
    const { outcome } = await kit.check([...signIn('Teen 15'), openPath('/settings'), FINISH, FINISH, FINISH], {}, { autoOpenSettings: true })
    const all = lineText(outcome.steps)
    expect(all).toMatch(/clicked button "Open settings menu"/)
    for (const name of ['Post privacy', 'Notifications', 'Sharing']) expect(outcome.steps.some((s) => s.line.includes(`clicked tab "${name}"`) && s.outcome === 'done')).toBe(true)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
  })
})
