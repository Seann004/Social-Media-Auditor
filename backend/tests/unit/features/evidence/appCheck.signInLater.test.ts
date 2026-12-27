import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, openPath, signIn, type CheckKit } from '../../../fixtures/checkWorld.js'
import { isFullSweep } from '../../../../src/features/evidence/appSteps.js'
import { refOf } from '../../../fixtures/fakeAgent.js'

/**
 * An app whose address is a public start page, as Mastodon's /start: the sign-in form only shows once the AI follows
 * "Log in". The check signs in by itself there too, instead of letting the AI finish on the sign-in form.
 */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: CheckKit

beforeEach(async () => {
  world = await startAppWorld()
  kit = createCheckKit(world, [world.teen, world.adult], { ...world.app, appUrl: `${world.social.url}/welcome` })
})

afterEach(async () => {
  await kit.pool.closeAll()
  await world.close()
})

afterAll(async () => {
  await closeBrowser()
})

const FINISH = { type: 'finish', observations: 'Seen.', evidenceSteps: [] } as const
const LOG_IN = (p: Parameters<typeof refOf>[0]) => ({ type: 'click', ref: refOf(p, 'link', 'Log in') }) as const

describe('runCheck: signing in when the form shows later', () => {
  it('signs in by itself once an action leads to the sign-in form, and asks the AI again on the signed-in page', async () => {
    const { outcome, agent } = await kit.check([{ type: 'switch_account', account: 'Teen 15' }, LOG_IN, FINISH, FINISH, FINISH], {}, { autoSignIn: true })

    const lines = outcome.steps.map((s) => s.line)
    expect(lines[0]).toContain('switched to Teen 15 → page /welcome opened')
    expect(lines[1]).toContain('clicked link "Log in" → page /login opened')
    expect(lines[2]).toContain('filled the login of Teen 15')
    expect(lines[3]).toContain('filled the password of Teen 15')
    expect(lines[4]).toContain('clicked button "Sign in" → page /home opened')
    expect(agent.prompts[2].view?.url).toContain('/home')
    for (const secret of ['teen.login@example.test', TEEN_PASSWORD]) expect(JSON.stringify(outcome.steps)).not.toContain(secret)
  })

  it('leaves the form to the AI when the option is off', async () => {
    const { outcome } = await kit.check([{ type: 'switch_account', account: 'Teen 15' }, LOG_IN, FINISH, FINISH], {})

    expect(outcome.steps.map((s) => s.line).join('\n')).not.toContain('filled the login')
  })
})

describe('runCheck: settings links a visitor sees', () => {
  const SWITCH = { type: 'switch_account', account: 'Teen 15' } as const

  it('never says that every settings section was opened from the pages of a signed-out account', async () => {
    const { outcome } = await kit.check([SWITCH, openPath('/accounts/manage'), openPath('/accounts/start'), FINISH, FINISH, FINISH], {}, { autoOpenSettings: true })

    expect(outcome.steps.map((s) => s.line).join('\n')).toContain('/accounts/manage')
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(0)
  })

  it('names only the account\'s own sections once it is signed in', async () => {
    const { outcome } = await kit.check(
      [SWITCH, openPath('/accounts/manage'), openPath('/login'), ...signIn('Teen 15').slice(1), openPath('/settings'), FINISH, FINISH, FINISH],
      {},
      { autoOpenSettings: true },
    )

    const sweep = outcome.steps.filter(isFullSweep)
    expect(sweep).toHaveLength(1)
    expect(sweep[0].line).not.toMatch(/Log in|Social/)
    expect(sweep[0].line).toMatch(/Opened: Settings\./)
  })
})
