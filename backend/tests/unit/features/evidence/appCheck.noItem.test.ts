import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildStepPrompt } from '../../../../src/features/evidence/appAgent.js'
import { unfinishedAppItems } from '../../../../src/features/evidence/appRunPlan.js'
import { putBack, type CheckSetup } from '../../../../src/features/evidence/appRunSetup.js'
import { isFullSweep } from '../../../../src/features/evidence/appSteps.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { registerLiveRun, resetLiveRuns } from '../../../../src/features/evidence/liveRun.js'
import type { RunCtx } from '../../../../src/features/evidence/runnerShared.js'
import { ADULT_PASSWORD, startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, createMeter, ITEM, on, openPath, RUN, type CheckKit } from '../../../fixtures/checkWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** The settings walk on its own: it saves an app's screens for no checklist item, and asks the AI nothing. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 4 })

const WALK = { item: null, tour: true } as const
const BY_ITSELF = { autoSignIn: true, autoOpenSettings: true }
const SECTIONS = ['privacy', 'notifications', 'contact', 'messaging', 'sharing']
const FINISH = { type: 'finish', observations: 'Seen.', evidenceSteps: [] } as const
/** A section of the settings that is switched on by the click that opens it. It stays on after a reload. */
const QUIET_HOURS = `<button type="button" id="quiet" aria-expanded="false" aria-pressed="false">Quiet hours</button>
<script>
  const quiet = document.getElementById('quiet')
  quiet.setAttribute('aria-pressed', localStorage.getItem('quiet') ?? 'false')
  quiet.addEventListener('click', () => {
    const on = String(quiet.getAttribute('aria-pressed') !== 'true')
    localStorage.setItem('quiet', on)
    quiet.setAttribute('aria-pressed', on)
    quiet.setAttribute('aria-expanded', 'true')
  })
</script>`

let world: AppWorld
let kit: CheckKit

beforeEach(async () => {
  world = await startAppWorld()
  world.social.setMode({ settingsMenu: true })
  kit = createCheckKit(world, [world.adult])
})

afterEach(async () => {
  resetLiveRuns()
  await kit.pool.closeAll()
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

/** Puts back what the run changed, as a run does at its end. */
function putBackAll() {
  const ctx = { run: RUN, signal: world.abort.signal } as unknown as RunCtx
  const setup = { appRepo: kit.appRepo, pool: kit.pool, agents: kit.safety.accounts, source: world.app, restoreGraceMs: 5_000, endSessions: () => undefined }
  return putBack(ctx, setup as unknown as CheckSetup, null)
}

describe('runCheck without an item', () => {
  it('records every settings section, no step with an item, and never asks the AI', async () => {
    const meter = createMeter()
    const { agent, outcome } = await kit.check([], { ...WALK, meter }, BY_ITSELF)
    const lines = outcome.steps.map((s) => s.line).join('\n')
    for (const section of SECTIONS) expect(lines).toContain(`opened /settings/${section}`)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    expect((await kit.appRepo.listSteps(RUN.id)).map((s) => s.itemId)).toEqual(outcome.steps.map(() => null))
    expect(outcome).toMatchObject({ stop: null, stoppedBy: null })
    expect(agent.prompts).toEqual([])
    expect(meter.used()).toBe(0)
  })

  it('goes on from the position it is given', async () => {
    const told: number[] = []
    const onStep = async (position: number): Promise<void> => {
      told.push(position)
    }
    const { outcome } = await kit.check([], { ...WALK, firstPosition: 41, onStep }, BY_ITSELF)
    expect(outcome.steps[0].line).toMatch(/^Step 41 · /)
    expect(outcome.steps.map((s) => s.position)).toEqual(outcome.steps.map((_, i) => 41 + i))
    expect(told).toEqual(outcome.steps.map((s) => s.position))
  })

  it('hands over each page it reads', async () => {
    const paths: string[] = []
    await kit.check([], { ...WALK, onView: (view) => paths.push(new URL(view.url).pathname) }, BY_ITSELF)
    for (const section of SECTIONS) expect(paths).toContain(`/settings/${section}`)
  })

  it('records a switch that opening a section flipped, and puts it back', async () => {
    world.social.setMode({ extraMenuHtml: QUIET_HOURS })
    const { outcome } = await kit.check([], WALK, BY_ITSELF)
    expect(outcome.changes).toMatchObject([{ itemId: null, control: 'Quiet hours', before: 'off', after: 'on', restored: false }])
    const stored = () => kit.pool.get('acc-adult')?.page.evaluate(() => localStorage.getItem('quiet'))
    expect(await stored()).toBe('true')
    expect(await putBackAll()).toEqual([])
    expect(await stored()).toBe('false')
  })

  it("puts back what the run's items changed too", async () => {
    const privacy = () => world.social.state().privateAccount.adult30
    await kit.check([{ type: 'switch_account', account: 'Adult 30' }, openPath('/settings'), on('switch', 'Private account', 'toggle'), FINISH, FINISH], {}, BY_ITSELF)
    expect(privacy()).toBe(true)
    expect(await putBackAll()).toEqual([])
    expect(privacy()).toBe(false)
  })

  it.each([
    ['a bot check', { extraMenuHtml: '<a href="/settings/verify">Verify</a>' }, '/settings/verify', 'The page is a bot check or an access block.'],
    ['a locked account', { extraMenuHtml: '<a href="/settings/screen-time">Screen time</a>', sectionBlock: { viewer: 'adult30', kind: 'locked' as const } }, '/settings/screen-time', 'The page reports suspicious activity or a locked account.'],
  ])('stops at %s and says why', async (_what, mode, path, why) => {
    world.social.setMode(mode)
    const { outcome } = await kit.check([], WALK, BY_ITSELF)
    expect(outcome.stoppedBy).toEqual({ url: `${world.social.url}${path}`, detail: why })
    expect(outcome.steps.at(-1)).toMatchObject({ outcome: 'blocked', itemId: null })
    expect(outcome.steps.filter(isFullSweep)).toEqual([])
  })

  it('says that it was cut off when the run is stopped', async () => {
    const abort = new AbortController()
    const onStep = async (position: number): Promise<void> => {
      if (position === 6) abort.abort()
    }
    const { outcome } = await kit.check([], { ...WALK, signal: abort.signal, onStep }, BY_ITSELF)
    expect(outcome.stop).toBe('timeout')
    expect(outcome.steps.filter(isFullSweep)).toEqual([])
  })

  it("stays out of an item's replay and of a run's unfinished items", async () => {
    await kit.check([], WALK, BY_ITSELF)
    expect(await kit.appRepo.listSteps(RUN.id, ITEM.id)).toEqual([])
    expect(await unfinishedAppItems(kit.repo, kit.appRepo, { projectId: RUN.projectId, capturedInRunId: RUN.id }, [ITEM.id])).toEqual([])
  })
})

describe('runCheck: the pages asked for after the settings walk', () => {
  const at = (path: string): string => `${world.social.url}${path}`
  const openedIn = (steps: readonly { line: string }[]): string[] => steps.flatMap(({ line }) => /· opened (\/\S+)/.exec(line)?.[1] ?? [])

  it('are opened once the record of the settings is made, which leaves them out, and are chosen by what the account has seen', async () => {
    const asked: string[][] = []
    const pagesAfterWalk = (opened: ReadonlySet<string>): string[] => {
      asked.push([...opened])
      return [at('/messages/new'), at('/filters')]
    }
    const views: string[] = []
    const { outcome } = await kit.check([], { ...WALK, pagesAfterWalk, onView: (view) => views.push(new URL(view.url).pathname) }, BY_ITSELF)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toEqual(expect.arrayContaining(['/home', '/settings', '/settings/privacy', '/settings/sharing']))
    expect(asked[0].every((path) => path.startsWith('/'))).toBe(true)
    expect(openedIn(outcome.steps).slice(-2)).toEqual(['/messages/new', '/filters'])
    expect(views.slice(-2)).toEqual(['/messages/new', '/filters'])
    const sweeps = outcome.steps.filter(isFullSweep)
    expect(sweeps).toHaveLength(1)
    expect(outcome.steps.indexOf(sweeps[0])).toBe(outcome.steps.length - 3)
    expect(outcome).toMatchObject({ stop: null, stoppedBy: null })
  })

  it('are opened too when the walk stopped at its limit, and the sections left stay left', async () => {
    const { outcome } = await kit.check([], { ...WALK, pagesAfterWalk: () => [at('/messages/new'), at('/filters')] }, { ...BY_ITSELF, tourMaxSections: 2 })
    expect(openedIn(outcome.steps).filter((path) => !path.startsWith('/settings'))).toEqual(['/messages/new', '/filters'])
    expect(openedIn(outcome.steps).filter((path) => path.startsWith('/settings'))).toHaveLength(2)
    expect(outcome.steps.filter(isFullSweep)).toEqual([])
  })

  it('end at a bot check', async () => {
    const { outcome } = await kit.check([], { ...WALK, pagesAfterWalk: () => [at('/checking-forever'), at('/filters')] }, BY_ITSELF)
    expect(outcome.stoppedBy).toMatchObject({ url: at('/checking-forever') })
    expect(openedIn(outcome.steps)).not.toContain('/filters')
  })

  it("aren't asked for when a bot check ended the walk", async () => {
    world.social.setMode({ extraMenuHtml: '<a href="/settings/verify">Verify</a>' })
    const pagesAfterWalk = vi.fn(() => [at('/filters')])
    await kit.check([], { ...WALK, pagesAfterWalk }, BY_ITSELF)
    expect(pagesAfterWalk).not.toHaveBeenCalled()
  })
})

describe('runCheck: a bot check nobody is waited for', () => {
  const NOBODY = { ...BY_ITSELF, blockWait: { maxMs: 8_000, pollMs: 100, where: 'nobody' as const } }
  const linesOf = (steps: readonly { line: string }[]): string => steps.map((s) => s.line).join('\n')

  it('goes on with the sections left once it cleared by itself, and says so in one step', async () => {
    world.social.setMode({ extraMenuHtml: '<a href="/settings/checking">Devices</a> <a href="/settings/screen-time">Screen time</a>' })
    const allowProviders = vi.fn()
    registerLiveRun({ runId: RUN.id, projectId: RUN.projectId, session: () => null, allowProviders })
    const views: string[] = []
    const { outcome } = await kit.check([], { ...WALK, onView: (view) => views.push(view.text) }, NOBODY)
    expect(outcome.steps.filter((s) => s.line.includes('A bot check showed and cleared by itself.'))).toHaveLength(1)
    expect(linesOf(outcome.steps)).not.toMatch(/waiting for you/i)
    expect(linesOf(outcome.steps)).toContain('opened /settings/screen-time')
    expect(views.some((text) => text.includes('Phones and computers this account was used on.'))).toBe(true)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    expect(allowProviders).not.toHaveBeenCalled()
  })

  it('stops at one that stays, with no word to a person', async () => {
    world.social.setMode({ extraMenuHtml: '<a href="/settings/verify">Verify</a> <a href="/settings/screen-time">Screen time</a>' })
    const { outcome } = await kit.check([], WALK, { ...NOBODY, blockWait: { ...NOBODY.blockWait, maxMs: 300 } })
    expect(outcome.stoppedBy).toMatchObject({ url: `${world.social.url}/settings/verify` })
    expect(linesOf(outcome.steps)).not.toMatch(/waiting for you/i)
    expect(linesOf(outcome.steps)).not.toContain('/settings/screen-time')
  })

  it("on an account's first page, looks at whether the account is signed in on the page behind it", async () => {
    world.social.setMode({ landingDraws: 'check_first' })
    const app = { ...world.app, appUrl: `${world.social.url}/landing` }
    const own = createCheckKit(world, [world.adult], app)
    try {
      const session = await own.pool.open(world.adult.id)
      const signedIn = await fetch(`${world.social.url}/login`, { method: 'POST', body: new URLSearchParams({ username: world.adult.loginName, password: ADULT_PASSWORD }), redirect: 'manual' })
      const sid = /sid=([0-9a-f]+)/.exec(signedIn.headers.get('set-cookie') ?? '')?.[1] ?? ''
      await session.page.context().addCookies([{ name: 'sid', value: sid, url: world.social.url }])
      const { outcome } = await own.check([], { ...WALK, mustBeSignedIn: true, connected: new Set([world.adult.id]) }, { ...NOBODY, secondLookMs: 0 })
      expect(outcome).toMatchObject({ stop: null, stoppedBy: null })
      expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
      expect((await own.repo.listPages(RUN.id)).map((p) => new URL(p.finalUrl ?? p.url).pathname)).toEqual(expect.arrayContaining(['/landing', '/settings', '/settings/privacy']))
      expect(world.social.state().loginAttempts).toHaveLength(1)
    } finally {
      await own.pool.closeAll()
    }
  })
})

describe('runCheck for an item that goes on from a later position', () => {
  it("takes the AI's evidence steps by the numbers the AI sees", async () => {
    const ends = { type: 'finish', observations: 'Seen.', evidenceSteps: [3, 42, 90] } as const
    // Asked three times: the first finish comes too early, and before the second counts the settings left are opened.
    const { agent, outcome } = await kit.check([{ type: 'switch_account', account: 'Adult 30' }, openPath('/settings'), ends, ends, ends], { firstPosition: 41 }, BY_ITSELF)
    expect(JSON.parse(buildStepPrompt(agent.prompts[1]).user).steps[0]).toMatch(/^41\. Step 41 · /)
    expect(outcome.evidenceSteps).toEqual([42])
  })
})
