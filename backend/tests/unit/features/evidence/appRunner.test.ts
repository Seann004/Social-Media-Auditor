import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GroqLimitError } from '../../../../src/lib/groq.js'
import { StepDecisionError } from '../../../../src/features/evidence/appAgent.js'
import { leftChangedLine } from '../../../../src/features/evidence/appCheck.js'
import { isFullSweep, SETTINGS_SWEEP_DONE } from '../../../../src/features/evidence/appSteps.js'
import { appPartialSummary, itemIdsOfLostCategories } from '../../../../src/features/evidence/appRunner.js'
import type { AppAction } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { ONE_STEP_TOKENS, runTokenCap } from '../../../../src/features/evidence/appBudget.js'
import { APP_HELP_PASSAGES, APP_MAX_TOKENS_PER_RUN, APP_RUN_TIMEOUT_MS, RUN_TIMEOUT_MS, STALE_RUN_MARGIN_MS } from '../../../../src/features/evidence/config.js'
import type { RunPatch } from '../../../../src/features/evidence/repository.js'
import { runEvidenceJob } from '../../../../src/features/evidence/runner.js'
import { categoryKey } from '../../../../src/features/evidence/runnerShared.js'
import { runTimeoutMsOf, sweepStaleRuns } from '../../../../src/features/evidence/runStart.js'
import { APP_ITEMS, createAppRunKit, judged, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import type { AssessedItem, AssessInput } from '../../../../src/features/evidence/assess.js'
import { PROJECT_ID, startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { on, openPath, signIn } from '../../../fixtures/checkWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { page } from '../../../fixtures/runnerWorld.js'
import { HELP_TEEN_TEXT, startHelpSite, type HelpSite } from '../../../fixtures/helpSite.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: AppRunKit

beforeEach(async () => {
  world = await startAppWorld()
  kit = await createAppRunKit(world)
})

afterEach(async () => {
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

const OPEN_TEEN: AppAction = { type: 'switch_account', account: 'Teen 15' }
const OPEN_ADULT: AppAction = { type: 'switch_account', account: 'Adult 30' }
const TOGGLE_PRIVATE = [...signIn('Teen 15'), openPath('/settings'), on('switch', 'Private account', 'toggle')]
/** Every question about an item, in order: the last one is asked after it was looked for in the app. */
const askedAbout = (itemId: string): AssessInput[] => kit.judged.filter((j) => j.items[0]?.id === itemId)
const textsOf = (input: AssessInput | undefined): string => (input?.passages ?? []).map((p) => p.text).join(' ')
/** This answer, quoting the first words of the first page. */
const quotingFirst = (input: AssessInput, over: Partial<AssessedItem>): AssessedItem => {
  const [shown] = input.passages.filter((p) => p.text.split(/\s+/).length >= 3)
  return judged(input.items[0]?.id ?? '', { ...over, quotes: [{ passageId: shown.id, text: shown.text }] })
}
const ids = (list: { itemId: string }[]) => list.map((s) => s.itemId)
const sorted = (list: string[]) => [...list].sort()

function recordPatches(): RunPatch[] {
  const patches: RunPatch[] = []
  const original = kit.repo.updateRun.bind(kit.repo)
  vi.spyOn(kit.repo, 'updateRun').mockImplementation(async (id, patch) => {
    patches.push(patch)
    return original(id, patch)
  })
  return patches
}

describe('appPartialSummary', () => {
  it.each([
    ['limit', 2, 'AI limit reached (the daily limit, or the Claude credit is used up); 2 items not checked'],
    ['tokens', 1, 'The AI budget for one run was used up; 1 item not checked'],
    ['timeout', 3, 'The run ran out of time; 3 items not checked'],
    ['no_account', 2, 'No test account could be used any more; 2 items not checked'],
    ['stopped', 2, 'Stopped; 2 items not checked'],
    ['submitted', 1, 'The audit was submitted, so checking ended; 1 item not checked'],
    ['error', 2, 'Something went wrong, so checking ended; 2 items not checked'],
    ['lost', 2, 'The server working on it stopped answering; 2 items not checked'],
    [null, 1, '1 item could not be checked'],
    [null, 4, '4 items could not be checked'],
  ] as const)('stop %s with %i unchecked', (stop, n, sentence) => {
    expect(appPartialSummary(stop, n)).toBe(sentence)
  })

  it('names the limit in dollars for an audit of the whole checklist', () => {
    expect(appPartialSummary('tokens', 14, 7.5)).toBe('The limit of $7.5 for one audit was reached; 14 items not checked')
  })
})

describe('itemIdsOfLostCategories', () => {
  it('lists the items not assessed by this run in the lost categories', () => {
    const lost = [categoryKey(APP_ITEMS[0])]
    expect(itemIdsOfLostCategories(APP_ITEMS, lost, new Set(['i1']))).toEqual(['i2'])
    expect(itemIdsOfLostCategories(APP_ITEMS, [], new Set())).toEqual([])
  })
})

describe('executeAppRun, a capture run', () => {
  it('C4: the judge is told the run\'s test accounts, with their ages and untouched status', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    await kit.run({ checkedItemIds: ['i1'] })
    expect(kit.judged[0].accounts).toEqual([
      { label: world.adult.label, ageGroup: world.adult.ageGroup, age: world.adult.age, untouched: false },
      { label: world.teen.label, ageGroup: world.teen.ageGroup, age: world.teen.age, untouched: false },
    ].sort((a, b) => a.label.localeCompare(b.label)))
  })

  it('checks only the picked items, in checklist order, and writes NO answers', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i3', 'i1'] })
    expect(run.status).toBe('completed')
    expect([...new Set(kit.prompts.map((p) => p.item.id))]).toEqual(['i1', 'i3'])
    expect(kit.judged.map((j) => j.items.map((i) => i.id))).toEqual([['i1'], ['i3'], ['i3']])
    expect(ids(await kit.suggestions(run.id))).toEqual(['i1', 'i3'])
    expect(run.categoriesTotal).toBe(2)
    expect(run.categoriesDone).toBe(2)
    expect(run.uncheckedItemIds).toEqual([])
    expect(kit.audit.applyAnswer).not.toHaveBeenCalled()
  })

  it('items not picked keep their earlier pages suggestion, carried with source pages', async () => {
    const earlier = await kit.seedPagesResult(['i1', 'i2', 'i3'])
    const before = await kit.suggestions(earlier.id)
    kit.scripts.i1 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(run.status).toBe('completed')
    const after = await kit.suggestions(run.id)
    const carried = after.filter((s) => s.itemId !== 'i1')
    expect(sorted(ids(carried))).toEqual(['i2', 'i3'])
    for (const copy of carried) {
      expect(copy.source).toBe('pages')
      expect(copy.originSuggestionId).toBe(before.find((s) => s.itemId === copy.itemId)?.id)
    }
    expect((await kit.repo.latestResultRun(PROJECT_ID))?.id).toBe(run.id)
  })

  it('an app suggestion replaces the earlier pages suggestion for a picked item', async () => {
    await kit.seedPagesResult(['i1'])
    kit.scripts.i1 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    const [own] = await kit.suggestions(run.id)
    expect(own).toMatchObject({ itemId: 'i1', source: 'app', originSuggestionId: null, suggestedResult: 'yes' })
  })

  it('updates currentItemId and currentStep as it goes, and clears currentItemId at the end', async () => {
    const patches = recordPatches()
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    // What was spent so far goes with each step, for a run that goes on after a restart.
    const step = (n: number) => ({ currentStep: n, tokensUsed: expect.any(Number) })
    const progress = patches.filter((p) => 'currentItemId' in p || 'currentStep' in p)
    expect(progress).toEqual([
      // Every item is first answered from the saved pages.
      { currentItemId: 'i1', currentStep: 0 },
      { currentItemId: 'i3', currentStep: 0 },
      // Each check's first finish is refused as too early (step 2) and the second is accepted (step 3): the screens saved
      // before didn't answer the item, so they don't count as looked for.
      { currentItemId: 'i1', currentStep: 0 },
      step(1),
      step(2),
      step(3),
      { currentItemId: 'i3', currentStep: 0 },
      step(1),
      step(2),
      step(3),
      expect.objectContaining({ currentItemId: null }),
    ])
    expect(run.currentItemId).toBeNull()
  })

  it("does not open again in a later item the settings pages an earlier item's sweep opened", async () => {
    world.social.setMode({ settingsLayout: 'collapsible' })
    kit.deps.app = { ...(kit.deps.app as NonNullable<typeof kit.deps.app>), autoOpenSettings: true }
    kit.scripts.i1 = [...signIn('Teen 15'), openPath('/settings')]
    kit.scripts.i3 = [...signIn('Teen 15'), openPath('/settings')]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const first = await kit.appRepo.listSteps(run.id, 'i1')
    const second = await kit.appRepo.listSteps(run.id, 'i3')
    const opensNotifications = (steps: { line: string }[]) => steps.filter((s) => /clicked button "Notifications"/.test(s.line)).length
    expect(opensNotifications(first)).toBe(1)
    expect(opensNotifications(second)).toBe(0)
  })

  it('signs an account in by itself when the option is on, so the AI is asked only for the switch', async () => {
    kit.deps.app = { ...(kit.deps.app as NonNullable<typeof kit.deps.app>), autoSignIn: true }
    kit.scripts.i1 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    const steps = await kit.appRepo.listSteps(run.id, 'i1')
    expect(steps.map((s) => s.action.type).slice(0, 4)).toEqual(['switch_account', 'fill_credential', 'fill_credential', 'click'])
    expect(steps.slice(0, 4).every((s) => s.outcome === 'done')).toBe(true)
    // The first question has no account; the second already shows the signed-in page.
    expect(kit.prompts[1].view?.url).toContain('/home')
    expect(run.status).toBe('completed')
  })

  it('leaves signing in to the AI when the option is off', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    const steps = await kit.appRepo.listSteps(run.id, 'i1')
    expect(steps.map((s) => s.action.type)).not.toContain('fill_credential')
  })

  it('one item that would use the whole budget is stopped at its share, so every item is checked and judged', async () => {
    const wander = Array.from({ length: 30 }, (_, i): AppAction => ({ type: 'open_link', url: `/settings?visit=${i}` }))
    kit.stepTokens.current = ONE_STEP_TOKENS
    kit.judgeTokens.current = 1_000
    kit.scripts.i1 = [OPEN_TEEN, ...wander]
    kit.scripts.i2 = [OPEN_TEEN, ...wander]
    kit.scripts.i3 = [OPEN_TEEN, ...wander]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    expect(run.status).toBe('completed')
    expect(kit.judged.map((j) => j.items[0].id)).toEqual(['i1', 'i2', 'i2', 'i3', 'i3'])
    expect(run.tokensUsed).toBeLessThanOrEqual(runTokenCap(3) + 1_000)
  })

  it('at the token cap ends partial: checked items keep suggestions, the rest are uncheckedItemIds', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    kit.judgeTokens.current = APP_MAX_TOKENS_PER_RUN
    const run = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    expect(run.status).toBe('partial')
    expect(ids(await kit.suggestions(run.id))).toEqual(['i1'])
    expect(run.uncheckedItemIds).toEqual(['i2', 'i3'])
    expect(run.error).toBe('The AI budget for one run was used up; 2 items not checked')
    expect(kit.prompts.some((p) => p.item.id !== 'i1')).toBe(false)
  })

  it('never spends more than one AI call past the cap, counting step and judge calls on the meter', async () => {
    kit.stepTokens.current = runTokenCap(3) / 3
    kit.judgeTokens.current = runTokenCap(3) / 3
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i2 = [OPEN_TEEN]
    kit.scripts.i3 = [OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    const cap = runTokenCap(3)
    let spent = 0
    for (const call of kit.aiCalls) {
      expect(spent).toBeLessThan(cap)
      spent += call.tokens
    }
    // i1 passes its share in one step and is judged; i2 is asked from the pages i1 opened, which reaches the cap: it isn't looked for.
    expect(kit.aiCalls.map((c) => [c.kind, c.itemId])).toEqual([
      ['step', 'i1'],
      ['judge', 'i1'],
      ['judge', 'i2'],
    ])
    expect(run.tokensUsed).toBe(cap)
    expect(run.status).toBe('partial')
    expect(run.uncheckedItemIds).toEqual(['i3'])
    const second = (await kit.suggestions(run.id)).find((s) => s.itemId === 'i2')
    expect(second).toMatchObject({ suggestedResult: null, reason: expect.stringContaining('did not get to look for it in the app') })
  })

  it('the cap reached before a judge call ends partial with that item unchecked and no judge call', async () => {
    kit.stepTokens.current = runTokenCap(2)
    kit.scripts.i1 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect(kit.judged).toHaveLength(0)
    expect(run.status).toBe('partial')
    expect(run.uncheckedItemIds).toEqual(['i1', 'i3'])
    expect(run.error).toBe('The AI budget for one run was used up; 2 items not checked')
    // One step reaches the cap: it is kept, and the item is not judged.
    expect(await kit.appRepo.listSteps(run.id, 'i1')).toHaveLength(1)
  })

  it('a Groq limit from the judge ends partial with that item unchecked', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    kit.judge.current = () => {
      throw new GroqLimitError(3_600)
    }
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect(run.status).toBe('partial')
    expect(await kit.suggestions(run.id)).toEqual([])
    expect(run.uncheckedItemIds).toEqual(['i1', 'i3'])
    expect(run.error).toBe('AI limit reached (the daily limit, or the Claude credit is used up); 2 items not checked')
    expect(kit.prompts.some((p) => p.item.id === 'i3')).toBe(false)
  })

  it('on GroqLimitError mid-check, still restores that check’s changes and ends partial', async () => {
    kit.scripts.i1 = [
      ...TOGGLE_PRIVATE,
      () => {
        throw new GroqLimitError(3_600)
      },
    ]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect(world.social.state().privateAccount.teen15).toBe(true)
    const changes = await kit.appRepo.listChanges(run.id)
    expect(changes.map((c) => [c.control, c.restored, c.restoreDetail])).toEqual([['Private account', true, 'Put back.']])
    expect(run.status).toBe('partial')
    expect(run.uncheckedItemIds).toEqual(['i1', 'i3'])
    expect(run.error).toBe('AI limit reached (the daily limit, or the Claude credit is used up); 2 items not checked')
    // Its steps are kept for a re-assess.
    expect((await kit.appRepo.listSteps(run.id, 'i1')).length).toBe(6)
    expect(kit.judged).toHaveLength(0)
  })

  it('a throw inside runCheck still restores the changes it recorded', async () => {
    kit.scripts.i1 = TOGGLE_PRIVATE
    const addStep = kit.appRepo.addStep.bind(kit.appRepo)
    let count = 0
    vi.spyOn(kit.appRepo, 'addStep').mockImplementation(async (input) => {
      count += 1
      if (count === 7) throw new Error('the database did not answer')
      return addStep(input)
    })
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect(world.social.state().privateAccount.teen15).toBe(true)
    expect((await kit.appRepo.listChanges(run.id)).map((c) => c.restored)).toEqual([true])
    expect(run.status).toBe('failed')
    expect(run.finishedAt).not.toBeNull()
    // The session pool was closed on the way out: no browser context of the run is left open.
    expect(world.browser.contexts()).toHaveLength(0)
  })

  it('a check that ends unfinished (three unreadable replies) is still judged from its steps', async () => {
    const unreadable = () => {
      throw new StepDecisionError('The reply could not be read.', 5)
    }
    kit.scripts.i1 = [OPEN_TEEN, unreadable, unreadable, unreadable]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect((await kit.appRepo.listSteps(run.id, 'i1')).map((s) => s.outcome)).toEqual(['done', 'failed', 'failed', 'failed'])
    expect(kit.judged.map((j) => j.items[0].id)).toEqual(['i1'])
    expect(ids(await kit.suggestions(run.id))).toEqual(['i1'])
    expect(run.status).toBe('completed')
  })

  describe('after the run timeout (ruling A22)', () => {
    const RUN_TIMEOUT_SENTINEL = 987_654
    const GRACE_SENTINEL = 876_543
    const OUT_OF_TIME = 'The run ran out of time before this could be put back.'

    /** Lets each test fire the run's timeout and the restore's grace when it chooses: both timers are captured by their delay. */
    function captureTimers(): Map<number, () => void> {
      const fired = new Map<number, () => void>()
      const real = globalThis.setTimeout
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
        if (ms === RUN_TIMEOUT_SENTINEL || ms === GRACE_SENTINEL) fired.set(ms, fn)
        return real(fn, ms, ...rest)
      }) as typeof setTimeout)
      kit.deps.runTimeoutMs = RUN_TIMEOUT_SENTINEL
      kit.deps.app = { ...kit.deps.app!, restoreGraceMs: GRACE_SENTINEL }
      return fired
    }

    it('a run that times out mid-check still puts its toggled switch back', async () => {
      const fired = captureTimers()
      kit.scripts.i1 = [
        ...TOGGLE_PRIVATE,
        () => {
          fired.get(RUN_TIMEOUT_SENTINEL)?.()
          return { type: 'finish', observations: '', evidenceSteps: [] }
        },
      ]
      const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
      expect(world.social.state().privateAccount.teen15).toBe(true)
      expect((await kit.appRepo.listChanges(run.id)).map((c) => [c.control, c.restored, c.restoreDetail])).toEqual([['Private account', true, 'Put back.']])
      expect(run.status).toBe('partial')
      expect(run.error).toBe('The run ran out of time; 2 items not checked')
      expect(kit.prompts.some((p) => p.item.id === 'i3')).toBe(false)
    })

    it('a restore that exceeds the grace records that the run ran out of time', async () => {
      const fired = captureTimers()
      kit.scripts.i1 = [
        ...TOGGLE_PRIVATE,
        () => {
          fired.get(RUN_TIMEOUT_SENTINEL)?.()
          return { type: 'finish', observations: '', evidenceSteps: [] }
        },
      ]
      const listChanges = kit.appRepo.listChanges.bind(kit.appRepo)
      vi.spyOn(kit.appRepo, 'listChanges').mockImplementation(async (runId, opts) => {
        // The grace runs out while the restore is reading what to put back.
        if (opts?.unrestoredOnly) fired.get(GRACE_SENTINEL)?.()
        return listChanges(runId, opts)
      })
      const run = await kit.run({ checkedItemIds: ['i1'] })
      expect(fired.has(GRACE_SENTINEL)).toBe(true)
      expect(world.social.state().privateAccount.teen15).toBe(false)
      expect((await kit.appRepo.listChanges(run.id)).map((c) => [c.restored, c.restoreDetail])).toEqual([[false, OUT_OF_TIME]])
      expect(run.status).toBe('partial')
    })
  })

  it('a check that ended with error gets no suggestion, is listed unchecked, and the run goes on', async () => {
    kit.scripts.i1 = [
      () => {
        throw new Error('Groq request failed with status 500')
      },
    ]
    kit.scripts.i3 = [OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect(ids(await kit.suggestions(run.id))).toEqual(['i3'])
    expect(run.status).toBe('partial')
    expect(run.uncheckedItemIds).toEqual(['i1'])
    expect(run.unassessedCategories).toEqual([categoryKey(APP_ITEMS[0])])
    expect(run.error).toBe('1 item could not be checked')
    expect(run.categoriesDone).toBe(2)
  })

  it('a carried copy that fails puts its items into uncheckedItemIds', async () => {
    await kit.seedPagesResult(['i1', 'i2', 'i3'])
    kit.scripts.i1 = [OPEN_TEEN]
    const add = kit.repo.addSuggestion.bind(kit.repo)
    vi.spyOn(kit.repo, 'addSuggestion').mockImplementation(async (input) => {
      if (input.itemId === 'i3' && input.originSuggestionId) throw new Error('the database did not answer')
      return add(input)
    })
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(sorted(ids(await kit.suggestions(run.id)))).toEqual(['i1', 'i2'])
    expect(run.status).toBe('partial')
    expect(run.uncheckedItemIds).toEqual(['i3'])
    expect(run.error).toBe('1 item could not be checked')
  })

  it('an unrestored change is listed and passed to the next check', async () => {
    kit.scripts.i1 = [
      ...TOGGLE_PRIVATE,
      () => {
        world.social.setMode({ hidePrivacySwitch: true })
        return { type: 'finish', observations: '', evidenceSteps: [] }
      },
    ]
    kit.scripts.i3 = [OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const left = await kit.appRepo.listChanges(run.id, { unrestoredOnly: true })
    expect(left.map((c) => [c.control, c.restoreDetail])).toEqual([['Private account', 'The control "Private account" was not found on /settings.']])
    const i3Prompts = kit.prompts.filter((p) => p.item.id === 'i3')
    expect(i3Prompts.length).toBeGreaterThan(0)
    for (const p of i3Prompts) expect(p.leftChanged).toEqual([leftChangedLine(left[0])])
    expect(run.status).toBe('completed')
  })

  it('a blocked check still gets a suggestion with an inaccessible flag, and the run goes on', async () => {
    world.social.setMode({ captchaOnLogin: true })
    kit.scripts.i1 = signIn('Teen 15')
    kit.scripts.i3 = [OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const suggestions = await kit.suggestions(run.id)
    expect(ids(suggestions)).toEqual(['i1', 'i3'])
    expect(suggestions[0].flags.map((f) => f.type)).toContain('inaccessible')
    expect(run.status).toBe('completed')
  })

  it('ignores robots.txt and the permission tickbox: getPermission is never called', async () => {
    const getPermission = vi.spyOn(kit.repo, 'getPermission')
    kit.scripts.i1 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(run.status).toBe('completed')
    expect(getPermission).not.toHaveBeenCalled()
  })

  it('sets startedAt and model like a pages run', async () => {
    const patches = recordPatches()
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(patches[0]).toMatchObject({ status: 'capturing', model: 'test-model' })
    expect(run.startedAt).not.toBeNull()
    expect(run.model).toBe('test-model')
  })

  it('fails with a plain sentence when the app source or secret key is missing', async () => {
    const removed = 'The app address or test accounts were removed before the run started.'
    const notConfigured = "Checking inside the app isn't configured on this server."

    kit.deps.app = { ...kit.deps.app!, secretKey: null }
    expect(await kit.run({ checkedItemIds: ['i1'] })).toMatchObject({ status: 'failed', error: notConfigured })
    kit.deps.app = null
    expect(await kit.run({ checkedItemIds: ['i1'] })).toMatchObject({ status: 'failed', error: notConfigured })
    expect(kit.browserProvider).not.toHaveBeenCalled()

    const restoreKit = await createAppRunKit(world)
    for (const account of await restoreKit.appRepo.listTestAccounts(PROJECT_ID)) await restoreKit.appRepo.deleteTestAccount(account.id)
    expect(await restoreKit.run({ checkedItemIds: ['i1'] })).toMatchObject({ status: 'failed', error: removed })

    const noSource = await createAppRunKit(world)
    vi.spyOn(noSource.appRepo, 'getAppSource').mockResolvedValue(null)
    expect(await noSource.run({ checkedItemIds: ['i1'] })).toMatchObject({ status: 'failed', error: removed })
    expect(noSource.browserProvider).not.toHaveBeenCalled()
  })

  it('a pages run after an app run replaces every suggestion it assesses', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    const app = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    expect(app.status).toBe('completed')
    await kit.repo.saveSource(PROJECT_ID, ['https://p.test/privacy'], 'u1')
    const text = 'Teen accounts are private by default. Teens can hide their activity status. Adults cannot message teens.'
    const deps = {
      ...kit.deps,
      capture: async (opts: { onPage: (p: ReturnType<typeof page>) => Promise<void> }) => opts.onPage(page('https://p.test/privacy', text)),
    }
    const created = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all' })
    await runEvidenceJob(created.id, deps as typeof kit.deps)
    const pages = await kit.repo.getRun(created.id)
    expect(pages?.status).toBe('completed')
    const suggestions = await kit.suggestions(created.id)
    expect(sorted(ids(suggestions))).toEqual(['i1', 'i2', 'i3'])
    for (const s of suggestions) expect(s).toMatchObject({ source: 'pages', originSuggestionId: null })
    expect((await kit.repo.latestResultRun(PROJECT_ID))?.id).toBe(created.id)
  })
})

describe('executeAppRun, the settings tour', () => {
  beforeEach(() => {
    world.social.setMode({ settingsMenu: true })
    kit.deps.app = { ...(kit.deps.app as NonNullable<typeof kit.deps.app>), autoSignIn: true, autoOpenSettings: true }
  })

  it("tours the settings of every account only in the first item's check", async () => {
    kit.scripts.i1 = []
    kit.scripts.i3 = []
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const first = await kit.appRepo.listSteps(run.id, 'i1')
    const second = await kit.appRepo.listSteps(run.id, 'i3')
    expect(first.filter(isFullSweep).map((s) => s.accountLabel).sort()).toEqual(['Adult 30', 'Teen 15'])
    expect(second.filter(isFullSweep)).toHaveLength(0)
    expect(second.some((s) => s.action.type === 'switch_account')).toBe(false)
  })

  it("sends the second item's judge the first item's full sweeps", async () => {
    kit.scripts.i1 = []
    kit.scripts.i3 = []
    await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const later = kit.judged[1]
    expect(later.passages.filter((p) => p.text.includes(SETTINGS_SWEEP_DONE)).length).toBeGreaterThanOrEqual(1)
  })
})

describe("executeAppRun, the app's daily time limit", () => {
  const LIMIT_SUMMARY = "The app's daily time limit for a test account was reached; run the rest another day"

  it('says what to do in the run summary', () => {
    expect(appPartialSummary('app_time_limit', 2)).toBe(LIMIT_SUMMARY)
  })

  it('stops the run at the limit page: the item is stored as blocked, the rest are not checked, and the AI is asked nothing more', async () => {
    world.social.setMode({ settingsMenu: true, extraMenuHtml: '<a href="/settings/screen-time">Screen time</a>', sectionBlock: { viewer: 'teen15', kind: 'time_limit' } })
    kit.scripts.i1 = [...signIn('Teen 15'), openPath('/settings/screen-time'), openPath('/home'), openPath('/settings')]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    expect(run.status).toBe('partial')
    expect(run.uncheckedItemIds).toEqual(['i2', 'i3'])
    expect(run.error).toBe(LIMIT_SUMMARY)
    const [first] = await kit.suggestions(run.id)
    expect(first?.itemId).toBe('i1')
    expect(first?.flags.some((f) => f.type === 'inaccessible' && /daily time limit/.test(f.reason))).toBe(true)
    // The AI was not asked anything after the limit page, and never about the other items.
    expect(kit.prompts.some((p) => p.item.id !== 'i1')).toBe(false)
    expect(kit.prompts.every((p) => !/screen-time/.test(p.view?.url ?? ''))).toBe(true)
  })

  it('stops the run when the settings tour meets the limit page, with no full sweep for that account', async () => {
    world.social.setMode({ settingsMenu: true, extraMenuHtml: '<a href="/settings/screen-time">Screen time</a>', sectionBlock: { viewer: 'teen15', kind: 'time_limit' } })
    kit.deps.app = { ...(kit.deps.app as NonNullable<typeof kit.deps.app>), autoSignIn: true, autoOpenSettings: true }
    kit.scripts.i1 = []
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(run.error).toBe(LIMIT_SUMMARY)
    expect(run.uncheckedItemIds).toEqual(['i2'])
    const steps = await kit.appRepo.listSteps(run.id, 'i1')
    expect(steps.filter(isFullSweep).map((s) => s.accountLabel)).not.toContain('Teen 15')
    expect(kit.prompts).toHaveLength(0)
  })
})

describe('executeAppRun, judging missed items again at the end', () => {
  const PROOF = 'Private account On' // 3 words: a shorter quote is never verified
  /** No answer for i1 the first time; then "yes", quoting the passage that holds the proof when one was sent. */
  function judgeLater(second: (input: AssessInput) => AssessedItem) {
    let i1Calls = 0
    kit.judge.current = (input) => {
      const id = input.items[0]?.id ?? ''
      if (id !== 'i1') return { results: [judged(id)], missingItemIds: [], tokensUsed: 100 }
      i1Calls += 1
      const result = i1Calls === 1 ? judged('i1', { suggestedResult: null, evidenceSufficient: false, quotes: [] }) : second(input)
      return { results: [result], missingItemIds: [], tokensUsed: 100 }
    }
    return () => i1Calls
  }
  const quoting = (input: AssessInput, text: string): AssessedItem => {
    const passage = input.passages.find((p) => p.text.includes(text))
    return judged('i1', { quotes: passage === undefined ? [] : [{ passageId: passage.id, text }] })
  }

  it("uses proof a later item found: item 1 ends with one stored \"yes\"", async () => {
    const calls = judgeLater((input) => quoting(input, PROOF))
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [...signIn('Teen 15'), openPath('/settings')]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const mine = (await kit.suggestions(run.id)).filter((s) => s.itemId === 'i1')
    expect(calls()).toBe(2)
    expect(mine).toHaveLength(1)
    expect(mine[0]?.suggestedResult).toBe('yes')
  })

  it('keeps the first judgement, stored once, when the second is no better', async () => {
    const calls = judgeLater(() => judged('i1', { suggestedResult: null, evidenceSufficient: false }))
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const mine = (await kit.suggestions(run.id)).filter((s) => s.itemId === 'i1')
    expect(calls()).toBe(2)
    expect(mine).toHaveLength(1)
    expect(mine[0]?.suggestedResult).toBeNull()
  })

  it.each([
    ['a partial answer', () => judged('i1', { suggestedResult: 'partially', quotes: [] })],
    ['a "yes" whose quote is on no page', () => judged('i1', { quotes: [{ passageId: null, text: 'Words on no page at all.' }] })],
  ])('keeps the first judgement when the second is %s', async (_, second) => {
    judgeLater(second)
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const mine = (await kit.suggestions(run.id)).filter((s) => s.itemId === 'i1')
    expect(mine).toHaveLength(1)
    expect(mine[0]?.suggestedResult).toBeNull()
  })

  it('does not judge again an item that already had an answer', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [OPEN_ADULT]
    await kit.run({ checkedItemIds: ['i1', 'i3'] })
    // i3 is asked from the pages i1 opened, and again once it was looked for.
    expect(kit.judged.map((j) => j.items[0]?.id)).toEqual(['i1', 'i3', 'i3'])
  })

  it('stores every waiting first judgement when the token cap stops the run', async () => {
    judgeLater((input) => quoting(input, PROOF))
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [OPEN_ADULT]
    kit.judgeTokens.current = APP_MAX_TOKENS_PER_RUN
    kit.judge.current = (input) => ({ results: [judged(input.items[0]?.id ?? '', { suggestedResult: null, evidenceSufficient: false })], missingItemIds: [], tokensUsed: APP_MAX_TOKENS_PER_RUN })
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const mine = (await kit.suggestions(run.id)).filter((s) => s.itemId === 'i1')
    expect(mine).toHaveLength(1)
    // The cap was reached: no second judgement was asked for.
    expect(kit.judged.filter((j) => j.items[0]?.id === 'i1')).toHaveLength(1)
  })

  it('asks the AI nothing more after an AI limit stops the run, and stores the waiting first judgement', async () => {
    let i1Calls = 0
    kit.judge.current = (input) => {
      const id = input.items[0]?.id ?? ''
      if (id === 'i3') throw new GroqLimitError(3_600)
      i1Calls += 1
      return { results: [judged(id, { suggestedResult: null, evidenceSufficient: false, quotes: [] })], missingItemIds: [], tokensUsed: 100 }
    }
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect(i1Calls).toBe(1)
    expect((await kit.suggestions(run.id)).filter((s) => s.itemId === 'i1')).toHaveLength(1)
  })

  it('stores the first judgement when storing the better second one fails', async () => {
    judgeLater((input) => quoting(input, PROOF))
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [...signIn('Teen 15'), openPath('/settings')]
    const add = kit.repo.addSuggestion.bind(kit.repo)
    vi.spyOn(kit.repo, 'addSuggestion').mockImplementation(async (input) => {
      if (input.itemId === 'i1' && input.suggestedResult === 'yes') throw new Error('database unavailable')
      return add(input)
    })
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const mine = (await kit.suggestions(run.id)).filter((s) => s.itemId === 'i1')
    expect(mine).toHaveLength(1)
    expect(mine[0]?.suggestedResult).toBeNull()
  })

  it('sends the judge up to 10 help passages', () => {
    expect(APP_HELP_PASSAGES).toBe(10)
  })
})

describe('executeAppRun, the run memory', () => {
  it('a later item is judged with the pages an earlier item opened', async () => {
    kit.scripts.i1 = [...signIn('Teen 15'), openPath('/settings')]
    kit.scripts.i3 = [OPEN_TEEN]
    await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect(askedAbout('i3')).toHaveLength(2)
    for (const asked of askedAbout('i3')) expect(textsOf(asked)).toMatch(/Private account/i)
  })

  it('leaves out of the run memory the pages of an account an earlier item changed a setting on', async () => {
    kit.scripts.i1 = [...TOGGLE_PRIVATE]
    kit.scripts.i3 = [OPEN_ADULT]
    await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect(textsOf(askedAbout('i1').at(-1))).toMatch(/Private account/i)
    expect(askedAbout('i3').length).toBeGreaterThan(0)
    const accounts = askedAbout('i3').flatMap((j) => [...(j.passageSources?.values() ?? [])]).flatMap((s) => ('account' in s ? [s.account] : []))
    expect(accounts).toContain('Adult 30')
    expect(accounts).not.toContain('Teen 15')
  })

  it('a later item\'s explorer is told the screens earlier items already saw', async () => {
    kit.scripts.i1 = [...signIn('Teen 15'), openPath('/settings')]
    kit.scripts.i3 = [OPEN_TEEN]
    await kit.run({ checkedItemIds: ['i1', 'i3'] })
    const firstOfLater = kit.prompts.find((p) => p.item.id === 'i3')
    expect((firstOfLater?.seenScreens ?? []).join('\n')).toMatch(/\/settings/)
    const firstOfFirst = kit.prompts.find((p) => p.item.id === 'i1')
    expect(firstOfFirst?.seenScreens ?? []).toEqual([])
  })
})

describe('executeAppRun, a re-assess', () => {
  it('re-assess re-judges stored steps and never calls browserProvider', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i3 = [OPEN_ADULT]
    const first = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    kit.browserProvider.mockClear()
    const stepPrompts = kit.prompts.length
    kit.judge.current = (input) => ({ results: [quotingFirst(input, { suggestedResult: 'no' })], missingItemIds: [], tokensUsed: 10 })
    const again = await kit.run({ checkedItemIds: ['i1', 'i3'], capturedInRunId: first.id })
    expect(kit.browserProvider).not.toHaveBeenCalled()
    expect(kit.prompts.length).toBe(stepPrompts)
    expect(again.status).toBe('completed')
    expect(again.startedAt).not.toBeNull()
    const own = (await kit.suggestions(again.id)).filter((s) => s.originSuggestionId === null)
    expect(own.map((s) => [s.itemId, s.source, s.suggestedResult])).toEqual([
      ['i1', 'app', 'no'],
      ['i3', 'app', 'no'],
    ])
  })

  it("re-assess gives a later item the run memory: the pages earlier items of the captured run opened", async () => {
    kit.scripts.i1 = [...signIn('Teen 15'), openPath('/settings')]
    kit.scripts.i3 = [OPEN_ADULT]
    const first = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    kit.judged.length = 0
    await kit.run({ checkedItemIds: ['i1', 'i3'], capturedInRunId: first.id })
    expect(kit.judged.map((j) => j.items[0].id)).toEqual(['i1', 'i3'])
    expect(textsOf(askedAbout('i3')[0])).toMatch(/Private account/i)
  })

  it('re-assess unfinished only judges checked items with steps and no suggestion', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i2 = [OPEN_TEEN]
    kit.judge.current = (input) => {
      if (input.items[0].id === 'i2' && kit.prompts.some((p) => p.item.id === 'i2')) throw new GroqLimitError(3_600)
      return { results: [quotingFirst(input, input.items[0].id === 'i1' ? {} : { suggestedResult: null, evidenceSufficient: false })], missingItemIds: [], tokensUsed: 10 }
    }
    const first = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    expect(first.uncheckedItemIds).toEqual(['i2', 'i3'])
    kit.judged.length = 0
    kit.judge.current = (input) => ({ results: input.items.map((i) => judged(i.id)), missingItemIds: [], tokensUsed: 10 })
    const again = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'], capturedInRunId: first.id, scope: 'unfinished' })
    expect(kit.judged.map((j) => j.items[0].id)).toEqual(['i2'])
    const suggestions = await kit.suggestions(again.id)
    expect(suggestions.find((s) => s.itemId === 'i2')?.originSuggestionId).toBeNull()
    expect(suggestions.find((s) => s.itemId === 'i1')?.originSuggestionId).not.toBeNull()
    // i3 was never opened in the app.
    expect(again.uncheckedItemIds).toEqual(['i3'])
    expect(again.status).toBe('partial')
  })
})

describe('run timeouts', () => {
  it('the run timeout of an app run is APP_RUN_TIMEOUT_MS, and isStale uses it', async () => {
    expect(runTimeoutMsOf({ source: 'app' })).toBe(APP_RUN_TIMEOUT_MS)
    expect(runTimeoutMsOf({ source: 'pages' })).toBe(RUN_TIMEOUT_MS)

    const startedAt = new Date(Date.now() - RUN_TIMEOUT_MS - STALE_RUN_MARGIN_MS - 60_000).toISOString()
    const app = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all', source: 'app', checkedItemIds: ['i1'] })
    await kit.repo.updateRun(app.id, { status: 'capturing', startedAt })
    expect((await sweepStaleRuns({ repo: kit.repo }, PROJECT_ID))?.id).toBe(app.id)

    await kit.repo.updateRun(app.id, { status: 'completed' })
    const pages = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all' })
    await kit.repo.updateRun(pages.id, { status: 'capturing', startedAt })
    expect(await sweepStaleRuns({ repo: kit.repo }, PROJECT_ID)).toBeNull()
    expect((await kit.repo.getRun(pages.id))?.status).toBe('failed')
  })
})

describe('executeAppRun with help pages', () => {
  const HELP = 'https://help.p.test/teen-privacy'
  async function seedHelpPages(): Promise<void> {
    const run = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all' })
    const help = await kit.repo.addPage(run.id, {
      url: HELP, finalUrl: null, httpStatus: 200, accessStatus: 'ok', accessDetail: null, title: 'Teen privacy', text: null,
      accessibilitySnapshot: null, screenshotPath: null, contentHash: null,
    })
    await kit.repo.addPassages(help.id, [{ position: 1, kind: 'text', text: 'New teen accounts are private by default.' }])
    await kit.repo.updateRun(run.id, { status: 'completed' })
  }
  const helpSent = (j: (typeof kit.judged)[number]) =>
    [...(j.passageSources?.values() ?? [])].some((s) => 'helpPage' in s && new URL(s.helpPage).pathname === new URL(HELP).pathname)

  it('a check run sends the matching help passage to the judge', async () => {
    await seedHelpPages()
    kit.scripts.i1 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(run.status).toBe('completed')
    // Asked from the help page alone, then again once it was looked for in the app.
    expect(kit.judged.map(helpSent)).toEqual([true, true])
    expect(kit.judged[0].passages.some((p) => p.text === 'New teen accounts are private by default.')).toBe(true)
  })

  it('a re-assess sends it too', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    const first = await kit.run({ checkedItemIds: ['i1'] })
    await seedHelpPages()
    await kit.run({ checkedItemIds: ['i1'], capturedInRunId: first.id })
    expect(kit.judged.map(helpSent)).toEqual([false, true])
  })

  it('without a finished pages run, no help passage is sent', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    await kit.run({ checkedItemIds: ['i1'] })
    expect(kit.judged.map(helpSent)).toEqual([false])
  })
})

describe('executeAppRun with help pages the app links to', () => {
  let help: HelpSite
  beforeEach(async () => {
    await world.close()
    help = await startHelpSite()
    world = await startAppWorld({ extraPrivateHosts: [help.host] })
    world.social.setMode({ helpCentreUrl: `${help.url}/` })
    kit = await createAppRunKit(world)
  })
  afterEach(async () => {
    await help.close()
  })

  const helpAddresses = (j: (typeof kit.judged)[number]) =>
    [...(j.passageSources?.values() ?? [])].flatMap((s) => ('helpPage' in s ? [new URL(s.helpPage).pathname] : []))

  it('reads the help pages the app links to and sends the matching one to the judge, with no help page typed in', async () => {
    kit.scripts.i1 = signIn('Teen 15')
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(run.status).toBe('completed')
    expect(helpAddresses(kit.judged[0])).toContain('/teen-accounts')
    expect(kit.judged[0].passages.some((p) => p.text.includes(HELP_TEEN_TEXT))).toBe(true)
    const steps = await kit.appRepo.listSteps(run.id, 'i1')
    expect(steps.at(-1)?.line).toContain('read the help pages')
    expect(steps.at(-1)?.line).toContain('/teen-accounts')
  })

  it('never sends a step page as a help passage', async () => {
    kit.scripts.i1 = signIn('Teen 15')
    const run = await kit.run({ checkedItemIds: ['i1'] })
    const stepPages = new Set((await kit.appRepo.listSteps(run.id)).map((s) => s.pageId))
    const helpIds = [...(kit.judged[0].passageSources?.entries() ?? [])].filter(([, s]) => 'helpPage' in s).map(([id]) => id)
    const helpPassages = kit.judged[0].passages.filter((p) => helpIds.includes(p.id))
    expect(helpPassages.length).toBeGreaterThan(0)
    expect(helpPassages.some((p) => stepPages.has(p.pageId))).toBe(false)
  })

  it('a re-judge uses the run’s own help pages without reading any page again', async () => {
    kit.scripts.i1 = signIn('Teen 15')
    const first = await kit.run({ checkedItemIds: ['i1'] })
    const requests = help.requests().length
    kit.judged.length = 0
    await kit.run({ checkedItemIds: ['i1'], capturedInRunId: first.id })
    expect(help.requests().length).toBe(requests)
    expect(helpAddresses(kit.judged[0])).toContain('/teen-accounts')
  })

  it('found and typed-in help pages are both used', async () => {
    const listed = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all' })
    const page = await kit.repo.addPage(listed.id, {
      url: 'https://typed.example.test/teens', finalUrl: null, httpStatus: 200, accessStatus: 'ok', accessDetail: null, title: 'Teens', text: null,
      accessibilitySnapshot: null, screenshotPath: null, contentHash: null,
    })
    await kit.repo.addPassages(page.id, [{ position: 1, kind: 'text', text: 'Teen accounts are private by default on every device.' }])
    await kit.repo.updateRun(listed.id, { status: 'completed' })
    kit.scripts.i1 = signIn('Teen 15')
    await kit.run({ checkedItemIds: ['i1'] })
    expect(helpAddresses(askedAbout('i1').at(-1) as AssessInput)).toEqual(expect.arrayContaining(['/teen-accounts', '/teens']))
  })
})
