import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCostCap, runTokenCap } from '../../../../src/features/evidence/appBudget.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import type { AssessedItem, AssessInput } from '../../../../src/features/evidence/assess.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { createAppRunKit, judged, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { connectAccount } from '../../../fixtures/connectedAccounts.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { finishedSaving, saveHelpPage, savePages } from '../../../fixtures/savedScreens.js'

/** A run of picked items answers from the pages an earlier run saved, and looks in the practice app only for what these leave open. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

const FILTERS = 'Hide posts that contain words you choose.'
const HELP = 'New teen accounts start as private accounts.'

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

/** This answer with a quote of the text, or none when no page holds it. */
function answerOf(input: AssessInput, text: string, over: Partial<AssessedItem> = {}): AssessedItem {
  const id = input.items[0]?.id ?? ''
  const holder = input.passages.find((p) => p.text.includes(text))
  return holder === undefined ? judged(id, { suggestedResult: null, evidenceSufficient: false }) : judged(id, { ...over, quotes: [{ passageId: holder.id, text }] })
}
const replying = (answer: (input: AssessInput) => AssessedItem) => (input: AssessInput) => ({ results: [answer(input)], missingItemIds: [], tokensUsed: kit.judgeTokens.current })
const lookedFor = (): string[] => [...new Set(kit.prompts.map((p) => p.item.id))]
const NOTHING = 'words that are on no page at all'

describe('a run of picked items', () => {
  it('answers from the saved pages first, and looks in the app only for the item they leave open', async () => {
    kit.judge.current = replying((input) => answerOf(input, input.items[0]?.id === 'i1' ? FILTERS : NOTHING))
    const run = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    expect(run.status).toBe('completed')
    expect(lookedFor()).toEqual(['i3'])
    const [first, second] = await kit.suggestions(run.id)
    expect(first).toMatchObject({ itemId: 'i1', suggestedResult: 'yes', source: 'app' })
    expect(first?.quotes).toEqual([expect.objectContaining({ quoteText: FILTERS, verified: true })])
    expect(second).toMatchObject({ itemId: 'i3', suggestedResult: null })
  })

  it('leaves its answers as suggestions', async () => {
    kit.judge.current = replying((input) => answerOf(input, FILTERS))
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(await kit.suggestions(run.id)).toHaveLength(2)
    expect(kit.audit.applyAnswer).not.toHaveBeenCalled()
  })

  it('answers from a help page alone without looking in the app, and says when it was saved', async () => {
    await saveHelpPage(kit, saving.id, { at: 'https://help.app.test/teens', texts: [HELP] })
    kit.judge.current = replying((input) => answerOf(input, HELP))
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(kit.prompts).toEqual([])
    const [stored] = await kit.suggestions(run.id)
    expect(stored?.suggestedResult).toBe('yes')
    expect(stored?.reason).toContain('This rests on a page saved on')
  })

  it('stops at its money limit and keeps the answers it has', async () => {
    kit.judgeTokens.current = runTokenCap(2)
    kit.judge.current = replying((input) => answerOf(input, FILTERS))
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(runCostCap(2)).toBeCloseTo(0.8, 10)
    expect(run.status).toBe('partial')
    expect(run.uncheckedItemIds).toEqual(['i2'])
    expect((await kit.suggestions(run.id)).map((s) => [s.itemId, s.suggestedResult])).toEqual([['i1', 'yes']])
  })

  it('keeps a "partly" from the saved pages when it is stopped while looking in the app', async () => {
    kit.stepTokens.current = runTokenCap(1)
    kit.judge.current = replying((input) => answerOf(input, FILTERS, { suggestedResult: 'partially' }))
    kit.scripts.i1 = [{ type: 'switch_account', account: 'Teen 15' }]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(lookedFor()).toEqual(['i1'])
    expect((await kit.suggestions(run.id)).map((s) => [s.itemId, s.suggestedResult])).toEqual([['i1', 'partially']])
  })
})

describe('a re-assess', () => {
  it('still judges from what the run did after the test accounts were removed', async () => {
    kit.judge.current = replying((input) => answerOf(input, NOTHING))
    kit.scripts.i3 = [{ type: 'switch_account', account: 'Teen 15' }]
    const first = await kit.run({ checkedItemIds: ['i1', 'i3'] })
    for (const { id } of await kit.appRepo.listTestAccounts(first.projectId)) await kit.appRepo.deleteTestAccount(id)
    const again = await kit.run({ checkedItemIds: ['i1', 'i3'], capturedInRunId: first.id })
    expect(again.status).toBe('completed')
    expect((await kit.suggestions(again.id)).length).toBeGreaterThan(0)
  })

  it('judges again an item that was answered from saved pages alone, and opens no browser', async () => {
    kit.judge.current = replying((input) => answerOf(input, FILTERS))
    const first = await kit.run({ checkedItemIds: ['i1'] })
    expect(kit.prompts).toEqual([])
    kit.browserProvider.mockClear()
    kit.judge.current = replying((input) => answerOf(input, FILTERS, { suggestedResult: 'no' }))
    const again = await kit.run({ checkedItemIds: ['i1'], capturedInRunId: first.id })
    expect(again.status).toBe('completed')
    expect(kit.browserProvider).not.toHaveBeenCalled()
    expect((await kit.suggestions(again.id)).map((s) => [s.itemId, s.suggestedResult])).toEqual([['i1', 'no']])
  })
})

describe('what is said about the steps just taken', () => {
  it('goes along with the question, only after the item was looked for', async () => {
    const said: string[][] = []
    const ask = kit.deps.app!.askMap!
    kit.deps.app = { ...kit.deps.app!, askMap: async (opts) => (said.push(JSON.parse((opts.user as { text: string }[])[1].text.replace(/^[^{]*/, '')).stepsTaken ?? []), ask(opts)) }
    kit.judge.current = replying((input) => answerOf(input, NOTHING))
    kit.scripts.i1 = [{ type: 'switch_account', account: 'Teen 15' }]
    await kit.run({ checkedItemIds: ['i1'] })
    expect(said[0]).toEqual([])
    expect(said.at(-1)?.join('\n')).toContain('Teen 15')
  })
})
