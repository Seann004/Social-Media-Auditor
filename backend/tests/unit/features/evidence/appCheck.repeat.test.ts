import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StepPrompt } from '../../../../src/features/evidence/appAgent.js'
import { REPEATED_ACTION } from '../../../../src/features/evidence/appCheck.js'
import { APP_STALLED_STEPS_BEFORE_STOP } from '../../../../src/features/evidence/config.js'
import { REPEATED_FILL, sameOpeningRefusal } from '../../../../src/features/evidence/appRepeat.js'
import { buildStepPrompt } from '../../../../src/features/evidence/appAgent.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { makeAccount, startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, on, openPath, signIn, type CheckKit } from '../../../fixtures/checkWorld.js'
import { refOf } from '../../../fixtures/fakeAgent.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: CheckKit

beforeEach(async () => {
  world = await startAppWorld()
  kit = createCheckKit(world)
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
const fillLogin = (p: StepPrompt) => ({ type: 'fill_credential', ref: refOf(p, 'textbox', 'Username'), account: 'Teen 15', field: 'login' }) as const

describe('runCheck: going back and forth between the same pages', () => {
  const [help, settings] = [openPath('/filters'), openPath('/family')]

  it('opens an address no fourth time when it showed the same three times, and says so', async () => {
    const { outcome } = await kit.check([...signIn('Teen 15'), help, settings, help, settings, help, settings, help, FINISH, FINISH])
    expect(outcome.steps.slice(4, 11).map((s) => s.outcome)).toEqual(['done', 'done', 'done', 'done', 'done', 'done', 'refused'])
    expect(outcome.steps[10].refusalReason).toBe(sameOpeningRefusal(5))
  })

  it('opens it again once it showed something else', async () => {
    const [changing, turn] = [openPath('/settings'), on('switch', 'Private account', 'toggle')]
    const { outcome } = await kit.check([...signIn('Teen 15'), changing, help, changing, turn, help, changing, help, changing, FINISH, FINISH])
    expect(outcome.steps.slice(4, 12).map((s) => s.outcome)).not.toContain('refused')
  })
})

describe('runCheck: a control called by its name', () => {
  it('is used when only one has that name, and is still refused when it would delete the account', async () => {
    const { outcome } = await kit.check([...signIn('Teen 15'), openPath('/settings'), { type: 'toggle', ref: 'Private account' }, { type: 'click', ref: 'Delete account' }, FINISH, FINISH])
    const [turned, deleted] = outcome.steps.slice(5, 7)
    expect(turned).toMatchObject({ outcome: 'done', action: { type: 'toggle' } })
    expect(deleted).toMatchObject({ outcome: 'refused' })
    expect(deleted.refusalReason).not.toContain('not on the page')
    expect(world.social.state().deleted).toEqual([])
  })
})

describe('runCheck: what a refused repeat says', () => {
  const fillPassword = (p: StepPrompt) => ({ type: 'fill_credential', ref: refOf(p, 'textbox', 'Password'), account: 'Teen 15', field: 'password' }) as const

  it('a fill repeated after both fields are filled points at the Sign in button (the live P-1 loop)', async () => {
    const [switchTo] = signIn('Teen 15')
    const { outcome, agent } = await kit.check([switchTo, fillLogin, fillPassword, fillLogin, fillLogin, FINISH, FINISH])
    expect(outcome.steps.slice(0, 5).map((s) => s.outcome)).toEqual(['done', 'done', 'done', 'done', 'refused'])
    const reason = outcome.steps[4].refusalReason ?? ''
    const button = refOf(agent.prompts[4], 'button', 'Sign in')
    expect(reason).toBe(`${REPEATED_FILL} Both fields are filled: click the "Sign in" button (${button}) next.`)
    // Still shown as a hint, and the AI reads it in its history.
    expect(outcome.steps[4].line).toContain('Asked to look further:')
    expect(agent.prompts[5].history.at(-1)).toContain('Both fields are filled')
    // The AI reads the history through buildStepPrompt, which cuts long lines: the hint must survive it.
    expect(buildStepPrompt(agent.prompts[5]).user).toContain(`click the \\"Sign in\\" button (${button}) next.`)
    for (const secret of ['teen.login@example.test', TEEN_PASSWORD]) expect(JSON.stringify(outcome.steps)).not.toContain(secret)
  })

  it('with only the login filled, it names the password field next', async () => {
    const [switchTo] = signIn('Teen 15')
    const { outcome, agent } = await kit.check([switchTo, fillLogin, fillLogin, FINISH, FINISH])
    const reason = outcome.steps[2].refusalReason ?? ''
    expect(reason).toBe(`${REPEATED_FILL} Next, fill "Password" (${refOf(agent.prompts[2], 'textbox', 'Password')}).`)
    expect(reason).not.toContain('Sign in')
    expect(reason).not.toContain('teen.login')
  })

  it('after a failed sign-in click, a later repeated fill is not told both fields are filled', async () => {
    const wrongTeen = makeAccount(
      { id: 'acc-teen', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.login@example.test', handles: ['teen15'] },
      'Not-The-Password',
      world.secretKey,
    )
    await kit.pool.closeAll()
    kit = createCheckKit(world, [wrongTeen, world.adult])
    const { outcome, agent } = await kit.check([...signIn('Teen 15'), fillLogin, fillLogin, FINISH, FINISH])
    expect(outcome.steps[3].line).toContain('Wrong password')
    expect(outcome.steps.slice(4, 6).map((s) => s.outcome)).toEqual(['done', 'refused'])
    const reason = outcome.steps[5].refusalReason ?? ''
    expect(reason).not.toContain('Both fields are filled')
    expect(reason).toBe(`${REPEATED_FILL} Next, fill "Password" (${refOf(agent.prompts[5], 'textbox', 'Password')}).`)
  })

  it('a repeat that is not a fill keeps the generic wording', async () => {
    // The first open moved to /settings; the second changed nothing, so the third repeats it.
    const settings = openPath('/settings')
    const { outcome } = await kit.check([...signIn('Teen 15'), settings, settings, settings, FINISH, FINISH])
    expect(outcome.steps[6]).toMatchObject({ outcome: 'refused', refusalReason: REPEATED_ACTION })
  })
})

describe('runCheck: the same action again on an unchanged page', () => {
  it('refuses an identical repeat that changed nothing, records it, and shows the AI why', async () => {
    const [switchTo] = signIn('Teen 15')
    const { outcome, agent } = await kit.check([switchTo, fillLogin, fillLogin, fillLogin, FINISH, FINISH])
    expect(outcome.steps.map((s) => s.outcome).slice(0, 4)).toEqual(['done', 'done', 'refused', 'refused'])
    // A fill repeat gets the short fill reason and its next step (see 'what a refused repeat says').
    expect(outcome.steps[2].refusalReason?.startsWith(REPEATED_FILL)).toBe(true)
    // A hint to change tactics, like the early-finish nudge: not a safety refusal.
    expect(outcome.steps[2].line.startsWith(`Step 3 · Teen 15 · Asked to look further: filled the login of Teen 15 into "Username". ${REPEATED_FILL}`)).toBe(true)
    expect(agent.prompts[3].history.at(-1)).toContain(REPEATED_FILL)
    // Not the early-finish nudge: the first finish after it is still refused as too early.
    expect(outcome.steps[4]).toMatchObject({ outcome: 'refused', refusalReason: expect.stringMatching(/^Finished too early/) })
  })

  it('a refused repeat counts as a step, so a looping AI still stops', async () => {
    const [switchTo] = signIn('Teen 15')
    const home = { type: 'open_link', url: '/home' } as const
    const { outcome, agent } = await kit.check([switchTo, ...Array.from({ length: 10 }, () => home)], {}, { maxSteps: 5 })
    // The switch is a sign-in step and is not counted; the first open is done and the next four are refused repeats.
    expect(outcome.steps).toHaveLength(6)
    expect(agent.prompts).toHaveLength(6)
    expect(outcome.steps.slice(2).every((s) => s.refusalReason?.startsWith(REPEATED_ACTION))).toBe(true)
  })

  it('allows the same click again when the last one changed the page', async () => {
    const wrongTeen = makeAccount(
      { id: 'acc-teen', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.login@example.test', handles: ['teen15'] },
      'Not-The-Password',
      world.secretKey,
    )
    await kit.pool.closeAll()
    kit = createCheckKit(world, [wrongTeen, world.adult])
    // The first click shows "Wrong password", so the second click is not a repeat on an unchanged page.
    const { outcome } = await kit.check([...signIn('Teen 15'), on('button', 'Sign in'), FINISH])
    expect(outcome.steps[3].line).toContain('now showing: "Wrong password"')
    expect(outcome.steps[4].outcome).toBe('done')
  })

  it('allows the same kind of action on a different field', async () => {
    const { outcome } = await kit.check([...signIn('Teen 15'), FINISH])
    expect(outcome.steps.slice(0, 4).map((s) => s.outcome)).toEqual(['done', 'done', 'done', 'done'])
  })

  it('allows the same action again once something else happened in between', async () => {
    const [switchTo] = signIn('Teen 15')
    const fillPassword = (p: StepPrompt) => ({ type: 'fill_credential', ref: refOf(p, 'textbox', 'Password'), account: 'Teen 15', field: 'password' }) as const
    const { outcome } = await kit.check([switchTo, fillLogin, fillPassword, fillLogin, FINISH])
    expect(outcome.steps.slice(0, 4).map((s) => s.outcome)).toEqual(['done', 'done', 'done', 'done'])
  })

  it('allows toggling the same switch again: its state changed, though the page text did not', async () => {
    const toggle = on('switch', 'Private account', 'toggle')
    const { outcome } = await kit.check([...signIn('Teen 15'), openPath('/settings'), toggle, toggle, FINISH])
    expect(outcome.steps.slice(5, 7).map((s) => s.outcome)).toEqual(['done', 'done'])
  })

  it('allows the same action again when the last one ended with the page still loading', async () => {
    const [switchTo] = signIn('Teen 15')
    const loading = (p: StepPrompt) => {
      // The app was busy: the action is reported done, but the page had not settled.
      vi.spyOn(kit.pool.get('acc-teen')!, 'execute').mockResolvedValue({ ok: true, detail: 'Filled. The page was still loading.' })
      return fillLogin(p)
    }
    const { outcome } = await kit.check([switchTo, loading, fillLogin, FINISH])
    expect(outcome.steps.slice(0, 3).map((s) => s.outcome)).toEqual(['done', 'done', 'done'])
  })

  it('refused repeats and the early-finish nudge each apply: repeats, then a finish refused once, then accepted', async () => {
    const [switchTo] = signIn('Teen 15')
    const { outcome } = await kit.check([switchTo, fillLogin, fillLogin, fillLogin, FINISH, FINISH])
    expect(outcome.steps.map((s) => [s.outcome, s.refusalReason?.slice(0, 20) ?? null])).toEqual([
      ['done', null],
      ['done', null],
      ['refused', REPEATED_FILL.slice(0, 20)],
      ['refused', REPEATED_FILL.slice(0, 20)],
      ['refused', 'Finished too early: '],
      ['done', null],
    ])
    expect(outcome.finished).toBe(true)
  })
})

describe('runCheck: a stuck AI', () => {
  it('stops after APP_STALLED_STEPS_BEFORE_STOP refused steps in a row instead of using every step', async () => {
    const [switchTo] = signIn('Teen 15')
    const { outcome, agent } = await kit.check([switchTo, fillLogin, ...Array.from({ length: 10 }, () => fillLogin)])
    const outcomes = outcome.steps.map((s) => s.outcome)
    expect(outcomes.slice(0, 2)).toEqual(['done', 'done'])
    expect(outcomes.slice(2)).toEqual(Array.from({ length: APP_STALLED_STEPS_BEFORE_STOP }, () => 'refused'))
    expect(outcome.finished).toBe(false)
    expect(agent.prompts).toHaveLength(2 + APP_STALLED_STEPS_BEFORE_STOP)
  })

  it('a step that gets through starts the count again', async () => {
    const [switchTo] = signIn('Teen 15')
    const settings = openPath('/settings')
    const { outcome } = await kit.check([switchTo, fillLogin, fillLogin, fillLogin, settings, fillLogin, fillLogin, FINISH, FINISH])
    expect(outcome.steps.length).toBeGreaterThan(5)
  })
})

describe('runCheck: going back to a dead end', () => {
  const kitAt = (path: string) => createCheckKit(world, [world.teen, world.adult], { ...world.app, appUrl: `${world.social.url}${path}` })
  const SWITCH = { type: 'switch_account', account: 'Teen 15' } as const
  const more = on('button', 'More')
  const lines = (steps: { outcome: string; refusalReason: string | null }[]) => steps.map((s) => [s.outcome, s.refusalReason])

  it('refuses a button that did nothing when the AI comes back to the same page and tries it again', async () => {
    await kit.pool.closeAll()
    kit = kitAt('/deadend')
    const { outcome } = await kit.check([SWITCH, more, on('link', 'Profile'), on('link', 'Home'), more, FINISH, FINISH, FINISH])
    expect(lines(outcome.steps.slice(1, 5))).toEqual([
      ['done', null],
      ['done', null],
      ['done', null],
      ['refused', REPEATED_ACTION],
    ])
  })

  it('never refuses a "More" that opens and closes a menu', async () => {
    await kit.pool.closeAll()
    kit = kitAt('/menu-page')
    const { outcome } = await kit.check([SWITCH, more, more, more, FINISH, FINISH, FINISH])
    expect(outcome.steps.slice(1, 4).map((s) => s.outcome)).toEqual(['done', 'done', 'done'])
    expect(outcome.steps[1].line).toContain('a menu or panel opened with: "General", "Help Center", "Studio", "Get Coins"')
  })

  it('a dead end of one account is not refused for another account on a page that looks the same', async () => {
    await kit.pool.closeAll()
    kit = kitAt('/deadend')
    const ADULT = { type: 'switch_account', account: 'Adult 30' } as const
    const { outcome } = await kit.check([SWITCH, more, on('link', 'Profile'), on('link', 'Home'), ADULT, more, SWITCH, more, FINISH, FINISH, FINISH])
    const byAccount = outcome.steps.filter((s) => s.line.includes('"More"')).map((s) => [s.accountLabel, s.outcome])
    expect(byAccount).toEqual([
      ['Teen 15', 'done'],
      ['Adult 30', 'done'],
      ['Teen 15', 'refused'],
    ])
  })

  it('allows the same click again once the page has changed', async () => {
    await kit.pool.closeAll()
    kit = kitAt('/deadend')
    const { outcome } = await kit.check([SWITCH, more, on('button', 'Load more'), more, FINISH, FINISH, FINISH])
    expect(outcome.steps.slice(1, 4).map((s) => s.outcome)).toEqual(['done', 'done', 'done'])
  })
})

describe('runCheck: a click that showed nothing new is not asked again', () => {
  const kitAt = (path: string) => createCheckKit(world, [world.teen, world.adult], { ...world.app, appUrl: `${world.social.url}${path}` })
  const SWITCH = { type: 'switch_account', account: 'Teen 15' } as const

  it('refuses a click that showed nothing new when it is asked again later on the same page, naming its step', async () => {
    await kit.pool.closeAll()
    kit = kitAt('/setting')
    const { outcome } = await kit.check([SWITCH, on('tab', 'Privacy'), on('tab', 'Account'), on('tab', 'Privacy'), FINISH, FINISH, FINISH])
    expect(outcome.steps[1].line).toMatch(/clicked tab "Privacy" → page unchanged$/)
    expect(outcome.steps[3].outcome).toBe('refused')
    expect(outcome.steps[3].refusalReason).toMatch(/^Clicked at step 2 already, and nothing new appeared/)
  })

  it('never refuses a switch clicked again', async () => {
    await kit.pool.closeAll()
    kit = kitAt('/setting')
    const flip = on('switch', 'Private account')
    const { outcome } = await kit.check([SWITCH, flip, on('tab', 'Account'), flip, FINISH, FINISH, FINISH])
    expect(outcome.steps.slice(1, 4).map((s) => s.outcome)).toEqual(['done', 'done', 'done'])
  })

  it('does not refuse the same click on another page', async () => {
    await kit.pool.closeAll()
    kit = kitAt('/deadend')
    const more = on('button', 'More')
    const { outcome } = await kit.check([SWITCH, more, openPath('/deadend?view=2'), more, FINISH, FINISH, FINISH])
    expect(outcome.steps.slice(1, 4).map((s) => s.outcome)).toEqual(['done', 'done', 'done'])
  })
})
