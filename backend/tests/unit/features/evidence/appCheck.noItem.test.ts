import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { unfinishedAppItems } from '../../../../src/features/evidence/appRunPlan.js'
import { putBack, type CheckSetup } from '../../../../src/features/evidence/appRunSetup.js'
import { isFullSweep } from '../../../../src/features/evidence/appSteps.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import type { RunCtx } from '../../../../src/features/evidence/runnerShared.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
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

describe('runCheck for an item that goes on from a later position', () => {
  it("takes the AI's evidence steps by the numbers the AI sees", async () => {
    const ends = { type: 'finish', observations: 'Seen.', evidenceSteps: [3, 42, 90] } as const
    // Asked three times: the first finish comes too early, and before the second counts the settings left are opened.
    const { agent, outcome } = await kit.check([{ type: 'switch_account', account: 'Adult 30' }, openPath('/settings'), ends, ends, ends], { firstPosition: 41 }, BY_ITSELF)
    expect(agent.prompts[1].history[0]).toMatch(/^Step 41 · /)
    expect(outcome.evidenceSteps).toEqual([42])
  })
})
