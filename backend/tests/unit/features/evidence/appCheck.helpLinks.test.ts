import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, signIn, type CheckKit } from '../../../fixtures/checkWorld.js'
import { startHelpSite, type HelpSite } from '../../../fixtures/helpSite.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let help: HelpSite
let kit: CheckKit

beforeEach(async () => {
  help = await startHelpSite()
  world = await startAppWorld({ extraPrivateHosts: [help.host] })
  world.social.setMode({ helpCentreUrl: `${help.url}/` })
  kit = createCheckKit(world)
})

afterEach(async () => {
  await kit.pool.closeAll()
  await world.close()
  await help.close()
})

afterAll(async () => {
  await closeBrowser()
})

const FINISH = { type: 'finish', observations: 'Seen.', evidenceSteps: [] } as const

describe('runCheck: help links the app shows', () => {
  it('returns the "Help centre" address seen on a page, and never steps onto the help site', async () => {
    const { outcome } = await kit.check([...signIn('Teen 15'), FINISH, FINISH])
    expect(outcome.helpLinks).toEqual([{ name: 'Help centre', url: `${help.url}/` }])
    expect(outcome.steps.some((s) => s.line.includes(help.host))).toBe(false)
    expect(help.requests()).toEqual([])
  })
})
