import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runTokenCap } from '../../../../src/features/evidence/appBudget.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import type { AssessedItem, AssessInput } from '../../../../src/features/evidence/assess.js'
import type { AppAction } from '../../../../src/features/evidence/appTypes.js'
import type { EvidenceRun, Suggestion } from '../../../../src/features/evidence/types.js'
import { APP_ITEMS, createAppRunKit, judged, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { PROJECT_ID, startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { connectAccount } from '../../../fixtures/connectedAccounts.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { finishedSaving, saveHelpPage, savePages } from '../../../fixtures/savedScreens.js'

/** A run answers every item from the saved pages and stores what it finds before it opens anything, so a server that stops loses little. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

const FILTERS = 'Hide posts that contain words you choose.'
const OPEN_APP: AppAction = { type: 'switch_account', account: 'Teen 15' }

let world: AppWorld
let kit: AppRunKit
let saving: EvidenceRun

beforeEach(async () => {
  world = await startAppWorld()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  kit = await createAppRunKit(world)
  await connectAccount(world, kit.appRepo, world.teen)
  saving = await finishedSaving(kit, { app: world.app, who: [world.teen] })
  await savePages(kit, saving.id, world.teen, [{ at: `${world.social.url}/filters`, title: 'Filters', texts: [FILTERS] }])
})
afterEach(async () => {
  await world.close()
  vi.restoreAllMocks()
})
afterAll(async () => {
  await closeBrowser()
})

const nothing = (id: string): AssessedItem => judged(id, { suggestedResult: null, evidenceSufficient: false })
/** This answer with a quote of the first page that the test picks, or none without one. */
function quoting(input: AssessInput, isIt: (text: string) => boolean, over: Partial<AssessedItem> = {}): AssessedItem {
  const id = input.items[0]?.id ?? ''
  const holder = input.passages.find((p) => isIt(p.text))
  return holder === undefined ? nothing(id) : judged(id, { ...over, quotes: [{ passageId: holder.id, text: holder.text }] })
}
const replying = (answer: (input: AssessInput, id: string) => AssessedItem) => (input: AssessInput) => ({
  results: [answer(input, input.items[0]?.id ?? '')],
  missingItemIds: [],
  tokensUsed: kit.judgeTokens.current,
})
const isFilters = (text: string): boolean => text === FILTERS
/** What a page of the app itself says, not the line of a step. */
const isAppText = (text: string): boolean => !isFilters(text) && !text.startsWith('Step') && text.split(/\s+/).length >= 3

const answersOf = (found: readonly Suggestion[]) => found.map((s) => [s.itemId, s.suggestedResult])
/** The answers that are stored by the time `at` runs. */
function storedWhen(): { look: () => void; first: () => Promise<Suggestion[]> } {
  const seen: Promise<Suggestion[]>[] = []
  const now = async (): Promise<Suggestion[]> => {
    const run = await kit.repo.activeRun(PROJECT_ID)
    return run === null ? [] : kit.repo.listSuggestions(run.id)
  }
  return { look: () => void seen.push(now()), first: () => seen[0] ?? Promise.resolve([]) }
}

describe('a setting that an earlier run could not put back', () => {
  /** An earlier run's record that it turned the switch: from off to on, so putting it back turns it off. */
  const leftBy = async (untouched: boolean): Promise<void> => {
    await kit.appRepo.updateTestAccount(world.teen.id, { untouched })
    const change = await kit.appRepo.addChange({
      runId: saving.id, itemId: null, accountId: world.teen.id, accountLabel: world.teen.label, pageUrl: `${world.social.url}/settings`,
      role: 'switch', control: 'Private account', before: 'off', after: 'on', saveControl: null,
    })
    await kit.appRepo.updateChange(change.id, { restored: false, restoreDetail: 'Putting this back would break a safety rule.' })
  }
  const isPrivate = (): boolean => world.social.state().privateAccount.teen15

  it('is put back before anything is answered, on an account that is kept untouched', async () => {
    await leftBy(true)
    let wasPrivate: boolean | null = null
    kit.judge.current = replying((_input, id) => {
      wasPrivate ??= isPrivate()
      return nothing(id)
    })
    await kit.run({ checkedItemIds: ['i1'] })
    expect(wasPrivate).toBe(false)
    expect(await kit.appRepo.listChanges(saving.id)).toMatchObject([{ restored: true, restoreDetail: 'Put back.' }])
  })

  it('stays as it is on any other account: somebody may have set it since', async () => {
    await leftBy(false)
    await kit.run({ checkedItemIds: ['i1'] })
    expect(isPrivate()).toBe(true)
  })
})

describe('the order of a run', () => {
  it('answers every item from the saved pages before it looks for any in the app', async () => {
    kit.judge.current = replying((input, id) => (id === 'i3' ? quoting(input, isFilters) : nothing(id)))
    const stored = storedWhen()
    kit.scripts.i1 = [() => (stored.look(), OPEN_APP)]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    const firstStep = kit.aiCalls.findIndex((c) => c.kind === 'step')
    expect(kit.aiCalls.slice(0, firstStep).filter((c) => c.kind === 'judge').map((c) => c.itemId)).toEqual(['i1', 'i2', 'i3'])
    expect(answersOf(await stored.first())).toEqual([['i3', 'yes']])
    expect(run.status).toBe('completed')
    expect(run.categoriesDone).toBe(3)
  })

  it('stores the answers before it opens a page again to check one', async () => {
    kit.judge.current = replying((input) => quoting(input, isFilters))
    const stored = storedWhen()
    const { guard } = kit.deps
    kit.deps.guard = { check: async (url) => (stored.look(), guard.check(url)) }
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    const early = await stored.first()
    expect(answersOf(early)).toEqual([['i1', 'yes'], ['i2', 'yes']])
    // Until its page is opened again, the answer says that it wasn't.
    expect(early[0]?.reason).toContain('which was not opened again')
    expect(answersOf(await kit.suggestions(run.id)).sort()).toEqual([['i1', 'yes'], ['i2', 'yes']])
  })

  it('stores a "partly" at once, and what a look in the app found before the next item', async () => {
    kit.judge.current = replying((input, id) => (id === 'i1' ? quoting(input, isFilters, { suggestedResult: 'partially' }) : id === 'i2' ? quoting(input, isAppText, { suggestedResult: 'partially' }) : nothing(id)))
    const [beforeFirst, beforeThird] = [storedWhen(), storedWhen()]
    kit.scripts.i1 = [() => (beforeFirst.look(), { type: 'finish', observations: '', evidenceSteps: [] })]
    kit.scripts.i2 = [OPEN_APP]
    kit.scripts.i3 = [() => (beforeThird.look(), OPEN_APP)]
    await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    expect(answersOf(await beforeFirst.first())).toEqual([['i1', 'partially']])
    expect(answersOf(await beforeThird.first()).sort()).toEqual([['i1', 'partially'], ['i2', 'partially']])
  })

  it('does not look for an item that the pages opened for an earlier one answer', async () => {
    kit.judge.current = replying((input, id) => (id === 'i3' ? quoting(input, isAppText) : nothing(id)))
    kit.scripts.i1 = [OPEN_APP]
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect([...new Set(kit.prompts.map((p) => p.item.id))]).toEqual(['i1'])
    expect((await kit.suggestions(run.id)).find((s) => s.itemId === 'i3')?.suggestedResult).toBe('yes')
  })

  it('holds no page of the app open between two items, and signs in no second time', async () => {
    kit.judge.current = replying((_, id) => nothing(id))
    const openPages = (): number => world.browser.contexts().flatMap((c) => c.pages()).length
    let between = -1
    kit.scripts.i1 = [OPEN_APP]
    kit.scripts.i2 = [OPEN_APP]
    // By now the help pages are read, which closes the app as well.
    kit.scripts.i3 = [() => ((between = openPages()), OPEN_APP)]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    expect(between).toBe(0)
    expect(run.status).toBe('completed')
    expect((await kit.appRepo.listSteps(run.id, 'i3')).filter((s) => s.outcome === 'done').length).toBeGreaterThan(0)
  })

  it('keeps the first answer when a better one cannot be stored', async () => {
    kit.judge.current = replying((input) => (input.passages.some((p) => isAppText(p.text)) ? quoting(input, isAppText) : quoting(input, isFilters, { suggestedResult: 'partially' })))
    kit.scripts.i1 = [OPEN_APP]
    const add = kit.repo.addSuggestion.bind(kit.repo)
    vi.spyOn(kit.repo, 'addSuggestion').mockImplementation(async (input) => {
      if (input.suggestedResult === 'yes') throw new Error('the store is away')
      return add(input)
    })
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(answersOf(await kit.suggestions(run.id))).toEqual([['i1', 'partially']])
  })

  it('keeps an answer that a page showed when a look in the app finds nothing, and says to check it', async () => {
    const BEFORE = 'Posts with bad words are always hidden.'
    await savePages(kit, saving.id, world.teen, [{ at: `${world.social.url}/filters`, title: 'Filters', texts: [BEFORE] }])
    kit.judge.current = replying((input, id) => (input.passages.some((p) => p.text === BEFORE) ? quoting(input, (text) => text === BEFORE) : nothing(id)))
    kit.scripts.i1 = [OPEN_APP]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(kit.prompts.length).toBeGreaterThan(0)
    const [stored] = await kit.suggestions(run.id)
    expect(stored?.suggestedResult).toBe('yes')
    expect(stored?.reason).toContain('Check this answer yourself.')
  })

  describe('an answer that only the platform states', () => {
    const CLAIM = 'Teen accounts are always private here.'
    const isClaim = (text: string): boolean => text === CLAIM
    const inApp = { group: 'look', part: 'privacy', needs: [], measure: 'none', why: '', textHash: '' } as const
    beforeEach(async () => {
      kit = await createAppRunKit(world, APP_ITEMS.map((i) => ({ ...i, place: inApp })))
      await connectAccount(world, kit.appRepo, world.teen)
      saving = await finishedSaving(kit, { app: world.app, who: [world.teen] })
      await savePages(kit, saving.id, world.teen, [{ at: `${world.social.url}/filters`, title: 'Filters', texts: [FILTERS] }])
      await saveHelpPage(kit, saving.id, { at: 'https://help.app.test/claim', title: 'Claim', texts: [CLAIM] })
    })

    it('is looked for in the app, after the items without any answer', async () => {
      kit.judge.current = replying((input, id) => (id === 'i1' ? quoting(input, isClaim) : nothing(id)))
      kit.scripts.i1 = [OPEN_APP]
      kit.scripts.i2 = [OPEN_APP]
      const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
      expect([...new Set(kit.prompts.map((p) => p.item.id))]).toEqual(['i2', 'i1'])
      expect(kit.prompts.find((p) => p.item.id === 'i1')?.isClaimed).toBe(true)
      expect(kit.prompts.find((p) => p.item.id === 'i2')?.isClaimed).not.toBe(true)
      const stored = (await kit.suggestions(run.id)).filter((s) => s.itemId === 'i1')
      expect(stored).toHaveLength(1)
      expect(stored[0]?.suggestedResult).toBe('yes')
      expect(stored[0]?.flags.map((f) => f.type)).toContain('not_seen_in_app')
    })

    it('is judged from what the app showed and the page that states it, not from every saved page again', async () => {
      const read: string[][] = []
      kit.judge.current = replying((input, id) => {
        if (id === 'i1') read.push(input.passages.map((p) => p.text))
        return quoting(input, isClaim)
      })
      kit.scripts.i1 = [OPEN_APP]
      await kit.run({ checkedItemIds: ['i1'] })
      expect(read).toHaveLength(2)
      expect(read[0]).toEqual(expect.arrayContaining([FILTERS, CLAIM]))
      expect(read[1]).toContain(CLAIM)
      expect(read[1]).not.toContain(FILTERS)
      expect(read[1]?.some((text) => isAppText(text) && !isClaim(text))).toBe(true)
    })

    it('is not judged again from what was opened for another item before the app is opened for it', async () => {
      const judgedItems: string[] = []
      kit.judge.current = replying((input, id) => (judgedItems.push(id), quoting(input, isClaim)))
      kit.scripts.i1 = [OPEN_APP]
      kit.scripts.i2 = [OPEN_APP]
      await kit.run({ checkedItemIds: ['i1', 'i2'] })
      expect(judgedItems).toEqual(['i1', 'i2', 'i1', 'i2'])
    })

    it('keeps its answer and says so when there is no budget left to open the app for it', async () => {
      kit.judge.current = replying((input) => quoting(input, isClaim))
      kit.judgeTokens.current = runTokenCap(1) - 20_000
      const run = await kit.run({ checkedItemIds: ['i1'] })
      expect(kit.prompts).toEqual([])
      const [stored] = await kit.suggestions(run.id)
      expect(stored?.suggestedResult).toBe('yes')
      expect(stored?.reason).toContain('This check did not get to look for it in the app.')
      expect(run.status).toBe('completed')
    })

    it('loses the mark once the app shows it', async () => {
      kit.judge.current = replying((input) => (input.passages.some((p) => isAppText(p.text) && !isClaim(p.text)) ? quoting(input, (text) => isAppText(text) && !isClaim(text)) : quoting(input, isClaim)))
      kit.scripts.i1 = [OPEN_APP]
      const run = await kit.run({ checkedItemIds: ['i1'] })
      const stored = await kit.suggestions(run.id)
      expect(answersOf(stored)).toEqual([['i1', 'yes']])
      expect(stored[0]?.flags.map((f) => f.type)).not.toContain('not_seen_in_app')
    })
  })

  it('judges every answer again whose page turns out to have changed, not only the first', async () => {
    const BEFORE = 'Posts with bad words are always hidden.'
    kit = await createAppRunKit(world)
    await kit.appRepo.saveAppSource(PROJECT_ID, { appUrl: `${world.social.url}/landing`, loginDomains: [] }, null)
    await connectAccount(world, kit.appRepo, world.teen)
    const old = await finishedSaving(kit, { app: { appUrl: `${world.social.url}/landing` }, who: [world.teen] })
    await savePages(kit, old.id, world.teen, [{ at: `${world.social.url}/filters`, title: 'Filters', texts: [BEFORE] }])
    kit.judge.current = replying((input, id) => (input.passages.some((p) => p.text === BEFORE) ? quoting(input, (text) => text === BEFORE) : { ...quoting(input, (text) => text.includes(FILTERS)), suggestedResult: 'no', reason: `Judged ${id} again.` }))
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(answersOf(await kit.suggestions(run.id)).sort()).toEqual([['i1', 'no'], ['i2', 'no']])
    expect(kit.prompts).toEqual([])
  })
})
