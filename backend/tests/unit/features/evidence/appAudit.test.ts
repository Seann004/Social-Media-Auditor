import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { auditStateOf } from '../../../../src/features/evidence/appAuditPlan.js'
import { auditTokenCap } from '../../../../src/features/evidence/appBudget.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { resetLiveRuns } from '../../../../src/features/evidence/liveRun.js'
import type { RunPatch } from '../../../../src/features/evidence/repository.js'
import { runEvidenceJob, stopRun } from '../../../../src/features/evidence/runner.js'
import type { AssessedItem } from '../../../../src/features/evidence/assess.js'
import {
  ACTIVITY,
  createAuditWorld,
  FAMILY,
  CHECK_TOKENS,
  HEAD,
  JUDGE_TOKENS,
  judgedByProof,
  LIMIT,
  NOT_SHOWN,
  patchOf,
  POSTS,
  PROOF,
  RECORDS,
  STARTER,
  WORDS,
  type AuditWorld,
  type AuditWorldOptions,
} from '../../../fixtures/auditWorld.js'
import { PROJECT_ID } from '../../../fixtures/appWorld.js'
import { on, openPath } from '../../../fixtures/checkWorld.js'
import type { ScriptEntry } from '../../../fixtures/fakeAgent.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { answer } from '../../../fixtures/runnerWorld.js'
import { finishedSaving } from '../../../fixtures/savedScreens.js'

/** An audit of a whole checklist: from the saved screens of the practice app, and in the app itself, with a stand-in AI. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 8 })

const FINISH: ScriptEntry = { type: 'finish', observations: 'Seen.', evidenceSteps: [] }
const AS_TEEN: ScriptEntry = { type: 'switch_account', account: 'Teen 15' }
const PRIVATE_SWITCH = on('switch', 'Private account', 'toggle')
const NOBODY = "No test account was connected, so this wasn't looked for in the app."

let w: AuditWorld
const begin = async (options?: AuditWorldOptions): Promise<AuditWorld> => {
  w = await createAuditWorld(options)
  return w
}

afterEach(async () => {
  resetLiveRuns()
  await w.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

/** Changes the stand-in AI's answer to one item. */
function judging(itemId: string, over: Partial<AssessedItem> | (() => void)): void {
  const before = w.kit.judge.current
  w.kit.judge.current = (input) => {
    const given = before(input)
    if (input.items[0].id !== itemId) return given
    if (typeof over !== 'function') return { ...given, results: given.results.map((r) => ({ ...r, ...over })) }
    over()
    return given
  }
}

describe('an audit of the whole checklist', () => {
  it('answers from the saved screens first, then looks in the app for what they leave open', async () => {
    const { kit, world } = await begin()
    const typed = world.social.state().loginAttempts.length
    const browsersAt: number[] = []
    const judge = kit.judge.current
    kit.judge.current = (input) => {
      browsersAt.push(kit.browserProvider.mock.calls.length)
      return judge(input)
    }
    let patches: RunPatch[] = []
    const watch = (call: Parameters<typeof patchOf>[0]): boolean => {
      patches = [...patches, patchOf(call) ?? {}]
      return false
    }
    const run = await w.turn(await w.newAudit(), { diesAt: watch })

    expect(run).toMatchObject({ status: 'completed', error: null, uncheckedItemIds: [], unassessedCategories: [], categoriesTotal: 6, categoriesDone: 6, currentItemId: null, model: 'test-model' })
    expect(run.startedAt).not.toBeNull()
    expect(run.finishedAt).not.toBeNull()
    expect(await w.answers(run)).toEqual({ posts: 'yes', activity: 'yes', words: 'yes', records: null, family: 'yes', limit: 'yes' })
    expect((await w.suggestionOf(run, 'records'))?.reason).toBe(`${NOT_SHOWN} This needs the provider's own records, which the app doesn't show.`)
    expect(await w.visits(run)).toEqual(['family', 'limit'])
    expect(patches.map((p) => p.currentItemId).filter((id) => typeof id === 'string')).toEqual(expect.arrayContaining(['family', 'limit']))
    // Every item is read once, and those looked for in the app are judged once more. The app is opened once, after all the reading.
    expect(w.judgedItems()).toEqual(['posts', 'activity', 'words', 'records', 'family', 'limit', 'family', 'limit'])
    expect(browsersAt).toEqual([0, 0, 0, 0, 0, 0, 1, 1])
    expect(world.social.state().loginAttempts).toHaveLength(typed)
    expect(run.tokensUsed).toBe(w.tokensSpent())
    expect(auditStateOf(run)).toMatchObject({ proven: ['posts', 'activity', 'words', 'family', 'limit'], answered: 5, sittings: 1, cutOff: 0, connected: ['acc-teen'], ending: 'done' })
    expect(w.notices().map((n) => n.to).sort()).toEqual([HEAD, STARTER])
  })

  it('answers items that are the same requirement once, and gives the others a copy', async () => {
    const { kit } = await begin({ items: [POSTS, ACTIVITY, WORDS], saved: [POSTS, ACTIVITY] })
    kit.audit.listDuplicateGroups = async () => [['posts', 'words']]
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'completed', categoriesTotal: 3, categoriesDone: 3 })
    expect(w.judgedItems()).toEqual(['posts', 'activity'])
    expect(await w.suggestionOf(run, 'words')).toMatchObject({ suggestedResult: 'yes', reason: expect.stringMatching(/^Same requirement as another item/), quotes: [{ verified: true }] })
    expect(auditStateOf(run)).toMatchObject({ proven: ['posts', 'words', 'activity'], answered: 3 })
  })

  it("lists such an item as not checked too when the other one couldn't be", async () => {
    const { kit } = await begin({ items: [FAMILY, WORDS], saved: [POSTS], connected: [] })
    kit.audit.listDuplicateGroups = async () => [['family', 'words']]
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', uncheckedItemIds: ['family', 'words'] })
    expect(await w.answers(run)).toEqual({ family: null, words: null })
  })

  it('leaves nothing open in the browser when its turn is over', async () => {
    const { world } = await begin()
    const before = world.browser.contexts().length
    const run = await w.turn(await w.newAudit())
    expect(await w.visits(run)).toEqual(['family', 'limit'])
    expect(world.browser.contexts()).toHaveLength(before)
  })

  it("leaves such an item its own earlier answer when it couldn't tell", async () => {
    const { kit } = await begin({ items: [FAMILY, WORDS], saved: [POSTS], connected: [] })
    kit.audit.listDuplicateGroups = async () => [['family', 'words']]
    const earlier = await w.earlierRun({ words: 'no' })
    const run = await w.turn(await w.newAudit())
    expect(await w.answers(run)).toEqual({ family: null, words: 'no' })
    expect((await w.suggestionOf(run, 'words'))?.originSuggestionId).toBe((await w.suggestionOf(earlier, 'words'))?.id)
  })

  it('keeps an answer that was found earlier when it finds none, and replaces it when it finds another', async () => {
    await begin({ items: [POSTS, FAMILY], saved: [POSTS], connected: [] })
    const earlier = await w.earlierRun({ posts: 'no', family: 'yes' })
    const run = await w.turn(await w.newAudit())
    expect(await w.answers(run)).toEqual({ posts: 'yes', family: 'yes' })
    expect(await w.suggestionOf(run, 'family')).toMatchObject({ reason: 'Found before for family.', originSuggestionId: (await w.suggestionOf(earlier, 'family'))?.id })
    expect((await w.suggestionOf(run, 'posts'))?.originSuggestionId).toBeNull()
    expect(auditStateOf(run)).toMatchObject({ proven: ['posts'], answered: 2 })
  })

  it('keeps its first answer when looking in the app finds none', async () => {
    const { kit } = await begin({ items: [FAMILY], saved: [POSTS] })
    let times = 0
    const judge = kit.judge.current
    kit.judge.current = (input) => {
      times += 1
      const { results, ...given } = judge(input)
      const over: Partial<AssessedItem> = times === 1 ? { suggestedResult: 'partially', reason: 'A part of it shows.', quotes: [{ passageId: input.passages.find((p) => p.text.includes(PROOF.posts.text))?.id ?? null, text: PROOF.posts.text }] } : { suggestedResult: null, reason: NOT_SHOWN, quotes: [] }
      return { ...given, results: results.map((r) => ({ ...r, ...over })) }
    }
    const run = await w.turn(await w.newAudit())
    expect(times).toBe(2)
    expect(await w.suggestionOf(run, 'family')).toMatchObject({ suggestedResult: 'partially', reason: 'A part of it shows.' })
    expect(run).toMatchObject({ status: 'completed', uncheckedItemIds: [] })
  })
})

describe('where an item shows', () => {
  it('spares a visit when the AI is sure that the app shows nothing of it, and says so', async () => {
    const { kit } = await begin()
    w.kinds.current = { family: { kind: 'neither' }, limit: { kind: 'code' } }
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'completed', uncheckedItemIds: [], error: null, tokensUsed: w.tokensSpent() })
    expect(await w.visits(run)).toEqual([])
    expect(kit.browserProvider).not.toHaveBeenCalled()
    expect((await w.suggestionOf(run, 'family'))?.reason).toBe(`${NOT_SHOWN} Nothing SafetyAudit can open would show this.`)
    expect((await w.suggestionOf(run, 'limit'))?.reason).toBe(`${NOT_SHOWN} This shows in the app's code, not in the app.`)
    // Asked once, and only about the items that are still open and that the checklist doesn't call a matter of documents.
    expect(w.sortItems).toHaveBeenCalledTimes(1)
    expect(w.sortItems.mock.calls[0][0]).toEqual([FAMILY, LIMIT].map(({ id, text, name, category, helpText }) => ({ id, text, name, category, helpText })))
    expect(w.sortItems.mock.calls[0][1]).toMatchObject({ apiKey: 'gsk_test_secret_key', model: 'test-model' })
  })

  it("visits every open item when the AI isn't sure, or couldn't say", async () => {
    await begin({ items: [FAMILY, LIMIT], saved: [POSTS] })
    w.kinds.current = { family: { kind: 'code', confidence: 'low' } }
    const run = await w.turn(await w.newAudit())
    expect(await w.visits(run)).toEqual(['family', 'limit'])
    expect(run.status).toBe('completed')
  })

  it('may cost no more than the audit has left', async () => {
    await begin()
    await w.turn(await w.newAudit())
    const spent = 6 * JUDGE_TOKENS + 3 * CHECK_TOKENS // six items read, three answers checked a second time
    expect(w.sortItems).toHaveBeenCalledOnce()
    expect(w.sortItems.mock.calls[0][1]).toMatchObject({ maxTokens: auditTokenCap() - spent })
  })

  it("isn't asked when nothing is left open", async () => {
    await begin({ items: [POSTS, RECORDS], saved: [POSTS] })
    const run = await w.turn(await w.newAudit())
    expect(run.status).toBe('completed')
    expect(w.sortItems).not.toHaveBeenCalled()
  })
})

describe('what happens during an audit', () => {
  it('skips an item that is taken off the checklist', async () => {
    const { kit } = await begin({ items: [POSTS, ACTIVITY, WORDS] })
    const add = kit.repo.addSuggestion.bind(kit.repo)
    vi.spyOn(kit.repo, 'addSuggestion').mockImplementation(async (input) => {
      if (input.itemId === 'activity') throw new Error('violates foreign key')
      return add(input)
    })
    judging('activity', () => {
      kit.audit.items = [POSTS, WORDS]
    })
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'completed', error: null, uncheckedItemIds: [], categoriesTotal: 2, categoriesDone: 2 })
    expect(await w.answers(run)).toEqual({ posts: 'yes', words: 'yes' })
  })

  it('ends without a word when its project is deleted', async () => {
    const { kit } = await begin()
    const { getRun, updateRun, addSuggestion } = kit.repo
    let gone = false
    const unless = <A extends unknown[], R>(work: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
      if (gone) throw new Error('violates foreign key')
      return work(...args)
    }
    vi.spyOn(kit.repo, 'getRun').mockImplementation(async (id) => (gone ? null : getRun(id)))
    vi.spyOn(kit.repo, 'updateRun').mockImplementation(unless(updateRun))
    vi.spyOn(kit.repo, 'addSuggestion').mockImplementation(unless(addSuggestion))
    judging('activity', () => {
      gone = true
    })
    const run = await w.newAudit()
    await expect(runEvidenceJob(run.id, w.deps())).resolves.toBeUndefined()
    expect(w.judgedItems()).toEqual(['posts', 'activity'])
    expect(w.notices()).toEqual([])
  })

  it('asks the AI nothing for a project that is no longer there', async () => {
    await begin()
    w.submission.current = null
    const run = await w.turn(await w.newAudit())
    expect(w.judgedItems()).toEqual([])
    expect(await w.answers(run)).toEqual({})
    expect(w.notices()).toEqual([])
  })

  describe('when looking for an item breaks off', () => {
    const logged: string[] = []
    const isBroken = (line: string): boolean => line.includes('Looking for item family in the app broke off')
    /** Both visits for the family item break off. The first one turned a setting off that can't be put back. */
    async function breaking(items: AuditWorldOptions['items']): Promise<void> {
      logged.length = 0
      const { kit, world } = await begin({ items, saved: [POSTS] })
      kit.scripts.family = [
        AS_TEEN,
        openPath('/settings'),
        PRIVATE_SWITCH,
        () => {
          world.social.setMode({ hidePrivacySwitch: true })
          return openPath('/family')
        },
        AS_TEEN,
        openPath('/family'),
      ]
      const { addStep } = kit.appRepo
      vi.spyOn(kit.appRepo, 'addStep').mockImplementation(async (step) => {
        if (step.itemId === 'family' && step.action.type === 'open_link' && step.action.url === '/family') throw new TypeError('cannot read properties of undefined')
        return addStep(step)
      })
      vi.spyOn(console, 'error').mockImplementation((...said) => void logged.push(said.join(' ')))
    }

    it('tells the visits after it what it left changed', async () => {
      await breaking([FAMILY, LIMIT])
      const run = await w.turn(await w.newAudit())
      expect(logged.filter(isBroken)).toHaveLength(2)
      expect(await w.answers(run)).toEqual({ family: null, limit: 'yes' })
      expect(w.kit.prompts.find((p) => p.item.id === 'limit')?.leftChanged).toEqual(['Teen 15: "Private account" on /settings is off (was on)'])
    })

    it("doesn't count it as one that stopped the server", async () => {
      await breaking([FAMILY])
      const run = await w.turn(await w.newAudit())
      expect(auditStateOf(run)).toMatchObject({ visits: { family: 2 }, cutOff: 0 })
      expect((await w.suggestionOf(run, 'family'))?.reason).toContain('Two visits to look for this were cut off.')
    })
  })

  it('leaves an item unchecked when the AI fails on it, and goes on with the others', async () => {
    await begin({ items: [POSTS, ACTIVITY, WORDS] })
    judging('activity', () => {
      throw new Error('the AI answered with nonsense')
    })
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', error: '1 item could not be checked.', uncheckedItemIds: ['activity'], unassessedCategories: ['g1__Privacy'], categoriesDone: 2 })
    expect(await w.answers(run)).toEqual({ posts: 'yes', words: 'yes' })
  })

  it('ends at the next item when the answers are submitted', async () => {
    await begin()
    judging('activity', () => {
      w.submission.current = 'pending_review'
    })
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', error: 'The audit was submitted, so checking ended; 4 items not checked.', uncheckedItemIds: ['words', 'records', 'family', 'limit'] })
    expect(await w.answers(run)).toEqual({ posts: 'yes', activity: 'yes' })
  })

  it('goes on when it cannot be read whether they are', async () => {
    const { kit } = await begin({ items: [POSTS, WORDS] })
    kit.audit.getSubmissionStatus = async () => {
      throw new Error('fetch failed')
    }
    expect(await w.turn(await w.newAudit())).toMatchObject({ status: 'completed', categoriesDone: 2 })
  })

  it('ends within the visit when it is stopped, puts the settings back, and keeps its answers', async () => {
    const { kit } = await begin()
    const run = await w.newAudit()
    kit.scripts.family = [
      AS_TEEN,
      openPath('/settings'),
      PRIVATE_SWITCH,
      () => {
        expect(w.isAccountAsBefore()).toBe(false)
        void kit.repo.updateRun(run.id, { stopRequestedAt: new Date().toISOString(), stopRequestedBy: HEAD })
        expect(stopRun(run.id)).toBe(true)
        return openPath('/family')
      },
    ]
    const done = await w.turn(run)
    expect(done).toMatchObject({ status: 'partial', error: 'Stopped; 2 items not checked.', uncheckedItemIds: ['family', 'limit'], currentItemId: null, categoriesDone: 4 })
    expect(await w.answers(done)).toEqual({ posts: 'yes', activity: 'yes', words: 'yes', records: null })
    expect(w.isAccountAsBefore()).toBe(true)
    // Nothing more was asked of the AI.
    expect(kit.aiCalls.at(-1)).toMatchObject({ kind: 'step', itemId: 'family' })
    expect(w.judgedItems()).toHaveLength(6)
    // Whoever stopped it knows.
    expect(w.notices().map((n) => n.to)).toEqual([STARTER])
    expect(stopRun(run.id)).toBe(false)
  })

  it('says which settings stay changed, and tells the visits after it', async () => {
    const { kit, world } = await begin({ items: [FAMILY, LIMIT], saved: [POSTS] })
    kit.scripts.family = [
      AS_TEEN,
      openPath('/settings'),
      PRIVATE_SWITCH,
      () => {
        world.social.setMode({ hidePrivacySwitch: true })
        return openPath('/family')
      },
      FINISH,
    ]
    const run = await w.turn(await w.newAudit())
    const line = 'Teen 15: "Private account" on /settings is off (was on)'
    expect(run).toMatchObject({ status: 'partial', error: `${line} and couldn't be put back.`, uncheckedItemIds: [] })
    expect(await w.answers(run)).toEqual({ family: 'yes', limit: 'yes' })
    expect(kit.prompts.find((p) => p.item.id === 'limit')?.leftChanged).toEqual([line])
  })

  it('ends with the answers it has when anything unexpected breaks', async () => {
    await begin()
    w.sortItems.mockRejectedValue(new TypeError('cannot read properties of undefined'))
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', error: 'Something went wrong, so checking ended; 3 items not checked.', uncheckedItemIds: ['records', 'family', 'limit'] })
    expect(await w.answers(run)).toEqual({ posts: 'yes', activity: 'yes', words: 'yes' })
    expect(w.notices()).toHaveLength(2)
  })

  it('leaves the project free when even its end breaks', async () => {
    const { kit } = await begin({ items: [POSTS] })
    const tellAuditFinished = vi.fn(async () => {
      throw new TypeError('cannot read properties of undefined')
    })
    const deps = w.deps()
    const run = await w.turn(await w.newAudit(), { deps: { app: { ...deps.app!, notices: { tellAuditFinished } } } })
    expect(run).toMatchObject({ status: 'partial', error: 'Something went wrong, so checking ended.', currentItemId: null })
    expect(run.finishedAt).not.toBeNull()
    expect(await kit.repo.activeRun(PROJECT_ID)).toBeNull()
    expect(await w.answers(run)).toEqual({ posts: 'yes' })
  })
})

describe('without an account to look with', () => {
  it('answers what the saved screens show, and says why it looked for nothing else', async () => {
    const { kit } = await begin({ connected: [] })
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', error: '2 items could not be checked. No test account is connected.', uncheckedItemIds: ['family', 'limit'], categoriesDone: 6 })
    expect((await w.suggestionOf(run, 'family'))?.reason).toBe(`${NOT_SHOWN} ${NOBODY}`)
    expect((await w.suggestionOf(run, 'records'))?.reason).toMatch(/provider's own records/)
    expect(kit.browserProvider).not.toHaveBeenCalled()
  })

  it('names the account that needs a person to sign it in', async () => {
    const { kit, world } = await begin({ items: [FAMILY], saved: [POSTS] })
    await kit.appRepo.updateTestAccount(world.teen.id, { connection: 'needs_reconnect' })
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', uncheckedItemIds: ['family'], error: "1 item could not be checked. Teen 15 can't be used in this run: it needs reconnecting." })
  })

  it.each([
    ['why its screens could not be saved', { state: { notes: { 'acc-teen': 'Teen 15: The page is a bot check or an access block.' } }, patch: { status: 'failed', error: 'No screen of the app could be saved. Teen 15: The page is a bot check or an access block.' } }, ' Teen 15: The page is a bot check or an access block.'],
    ['that nobody was connected', { patch: { status: 'failed', error: 'No screen of the app could be saved. No test account is connected.' } }, ' No test account is connected.'],
    ['that saving them was cut off', { patch: { status: 'failed', error: "Saving the app's screens was cut off: its server stopped." } }, " Saving the app's screens was cut off: its server stopped."],
    ['only that there are none', null, ''],
  ] as const)('ends before any AI call when no screen is saved, and says %s', async (_what, saving, why) => {
    const { kit, world } = await begin({ saved: null })
    if (saving !== null) await finishedSaving(kit, { app: world.app, who: [], ...saving })
    const run = await w.turn(await w.newAudit())
    const error = `No screen of the app could be saved, so nothing was audited.${why}`
    expect(run).toMatchObject({ status: 'failed', error, tokensUsed: 0 })
    expect(run.finishedAt).not.toBeNull()
    expect(kit.aiCalls).toEqual([])
    expect(kit.browserProvider).not.toHaveBeenCalled()
    expect(w.notices()).toEqual([HEAD, STARTER].map((to) => ({ to, title: "The AI audit of An audit couldn't be done", body: error })))
  })
})

describe('the end of an audit', () => {
  it('audits only the items it was asked for, and keeps the suggestions of the others', async () => {
    await begin({ connected: [] })
    const earlier = await w.earlierRun({ posts: 'no', activity: 'no', family: 'yes' })
    const run = await w.turn(await w.newAudit({ checkedItemIds: ['activity'] }))
    expect(run).toMatchObject({ status: 'completed', error: null, categoriesTotal: 1, categoriesDone: 1 })
    expect(w.judgedItems()).toEqual(['activity'])
    expect(await w.answers(run)).toEqual({ activity: 'yes', posts: 'no', family: 'yes' })
    expect((await w.suggestionOf(run, 'posts'))?.originSuggestionId).toBe((await w.suggestionOf(earlier, 'posts'))?.id)
    expect(w.notices()[0].body).toBe('The AI suggested an answer for 1 of 1 item. An auditor accepts or changes each one.')
  })

  it('marks an answer as accepted that an auditor had given already, but never one of its copies', async () => {
    const { kit } = await begin({ items: [POSTS, ACTIVITY, FAMILY], saved: [POSTS, ACTIVITY], connected: [] })
    kit.audit.answers = [answer('posts', 'compliant', 'a1'), answer('activity', 'non_compliant', 'a1'), answer('family', 'compliant', 'a1')]
    await w.earlierRun({ family: 'yes' })
    await w.turn(await w.newAudit())
    expect((await kit.repo.listDecisions(PROJECT_ID)).map(({ itemId, decision, origin, userId }) => ({ itemId, decision, origin, userId }))).toEqual([{ itemId: 'posts', decision: 'accepted', origin: 'auto_match', userId: null }])
  })

  it.each([
    ['whoever started it and the head auditor', STARTER, null, [HEAD, STARTER]],
    ['one person once', HEAD, null, [HEAD]],
    ['nobody who stopped it', STARTER, STARTER, [HEAD]],
  ])('is told to %s', async (_what, startedBy, stoppedBy, told) => {
    const { kit } = await begin({ items: [POSTS, WORDS], connected: [] })
    const run = await w.newAudit({ startedBy })
    if (stoppedBy !== null) await kit.repo.updateRun(run.id, { stopRequestedAt: new Date().toISOString(), stopRequestedBy: stoppedBy })
    await w.turn(run)
    expect(w.notices()).toEqual(
      told.map((to) =>
        stoppedBy === null
          ? { to, title: 'The AI audit of An audit is finished', body: 'The AI suggested an answer for 2 of 2 items. An auditor accepts or changes each one.' }
          : { to, title: 'The AI audit of An audit has ended', body: 'The AI suggested an answer for 0 of 2 items. Stopped; 2 items not checked.' },
      ),
    )
  })
})
