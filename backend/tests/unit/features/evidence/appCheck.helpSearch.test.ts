import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { UNTOUCHED_REASON } from '../../../../src/features/evidence/appSafety.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, openPath, type CheckKit } from '../../../fixtures/checkWorld.js'
import type { StepPrompt } from '../../../../src/features/evidence/appAgent.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: CheckKit

beforeEach(async () => {
  world = await startAppWorld()
  // The teen account is kept untouched.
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

const FINISH = { type: 'finish', observations: 'Seen.', evidenceSteps: [] } as const
const SWITCH_KEPT = { type: 'switch_account', account: 'Teen 15' } as const
const SEARCH = { type: 'search_help', text: 'private account' } as const
const FOUND = { read: [{ url: 'https://help.test/private', title: 'Make your account private' }, { url: 'https://help.test/search?q=private', title: 'Search results' }] }

describe('runCheck: the search_help action', () => {
  it('searches the help pages on the untouched account, once, with the AI\'s words, and records what was read', async () => {
    const searchHelp = vi.fn(async () => FOUND)
    const { outcome } = await kit.check([SWITCH_KEPT, SEARCH, FINISH, FINISH, FINISH], {}, { autoSignIn: true, searchHelp })
    expect(searchHelp).toHaveBeenCalledTimes(1)
    expect(searchHelp.mock.calls[0]?.[0]).toBe('private account')
    const step = outcome.steps.find((s) => s.action.type === 'search_help')
    expect(step?.outcome).toBe('done')
    expect(step?.line).toMatch(/Make your account private/)
    expect(step?.line).toMatch(/Search results/)
  })

  it("never starts a help search from the app's own pages", async () => {
    const searchHelp = vi.fn(async () => FOUND)
    await kit.check([SWITCH_KEPT, SEARCH, FINISH, FINISH, FINISH], {}, { autoSignIn: true, searchHelp })
    const startUrls = (searchHelp.mock.calls[0] as unknown as [string, string[]] | undefined)?.[1] ?? []
    expect(startUrls).not.toContain(world.app.appUrl)
  })

  it('refuses a help search before any help page is known, without searching', async () => {
    const searchHelp = vi.fn(async () => FOUND)
    const { outcome } = await kit.check([SEARCH, FINISH, FINISH], {}, { autoSignIn: true, searchHelp })
    expect(searchHelp).not.toHaveBeenCalled()
    const step = outcome.steps.find((s) => s.action.type === 'search_help')
    expect(step?.outcome).toBe('refused')
    expect(step?.refusalReason).toMatch(/help/i)
  })

  it('refuses a 4th help search in one check', async () => {
    const searchHelp = vi.fn(async () => FOUND)
    const { outcome } = await kit.check([SWITCH_KEPT, SEARCH, SEARCH, SEARCH, SEARCH, FINISH, FINISH], {}, { autoSignIn: true, searchHelp })
    expect(searchHelp).toHaveBeenCalledTimes(3)
    const searches = outcome.steps.filter((s) => s.action.type === 'search_help')
    expect(searches.map((s) => s.outcome)).toEqual(['done', 'done', 'done', 'refused'])
    expect(searches[3]?.refusalReason).toMatch(/limit/i)
  })

  it('records a help search that found no search box as failed, not done', async () => {
    const searchHelp = vi.fn(async () => ({ read: [] }))
    const { outcome } = await kit.check([SWITCH_KEPT, SEARCH, FINISH, FINISH], {}, { autoSignIn: true, searchHelp })
    expect(outcome.steps.find((s) => s.action.type === 'search_help')?.outcome).toBe('failed')
  })

  it('refuses typing into a field on the untouched account with the new wording', async () => {
    const typePost = (p: StepPrompt) => ({ type: 'type', ref: p.view?.elements.find((e) => e.tag === 'textarea')?.ref ?? 'none', text: 'Hi' }) as const
    const { outcome } = await kit.check([SWITCH_KEPT, openPath('/home'), typePost, FINISH, FINISH], {}, { autoSignIn: true })
    const refused = outcome.steps.find((s) => s.action.type === 'type')
    expect(refused?.refusalReason).toBe(UNTOUCHED_REASON)
    expect(UNTOUCHED_REASON).toMatch(/search_help/)
    expect(UNTOUCHED_REASON).toMatch(/switch to an account that is not kept untouched/)
  })
})
