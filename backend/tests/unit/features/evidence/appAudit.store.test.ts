import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dropCutShort, fromStore, saveState, storeAnswer, StoreAway } from '../../../../src/features/evidence/appAuditStore.js'
import { auditStateOf } from '../../../../src/features/evidence/appAuditPlan.js'
import type { NewSuggestion } from '../../../../src/features/evidence/repository.js'
import { RunGoneError } from '../../../../src/features/evidence/runnerShared.js'
import type { FlagType, SuggestedResult } from '../../../../src/features/evidence/types.js'
import { PROJECT_ID } from '../../../fixtures/appWorld.js'
import { createJudgeKit, type JudgeKit } from '../../../fixtures/judgeKit.js'
import { quietLogUnlessTestFails } from '../../../fixtures/pages.js'

/** How an audit reads and writes, over hours, on a database that is away now and then. */
let kit: JudgeKit
beforeEach(async () => {
  quietLogUnlessTestFails()
  kit = await createJudgeKit()
})

const QUOTE = { passageId: null, pageId: null, quoteText: 'Private account', verified: true, highlightScreenshotPath: null }
const newAnswer = (itemId: string, over: Partial<NewSuggestion> = {}): NewSuggestion => ({
  runId: kit.run.id,
  projectId: PROJECT_ID,
  itemId,
  suggestedResult: 'yes',
  reason: 'It says so.',
  confidence: 'high',
  flags: [],
  passageIdsSent: [],
  source: 'app',
  quotes: [QUOTE],
  ...over,
})
const stored = async (): Promise<[string, number][]> => (await kit.repo.listSuggestions(kit.run.id)).map((s) => [s.itemId, s.quotes.length])

describe('storeAnswer', () => {
  /** The first try reaches the database, but its reply gets lost on the way. */
  const losesFirstReply = (half: boolean) => {
    const { addSuggestion } = kit.repo
    let tries = 0
    return vi.spyOn(kit.repo, 'addSuggestion').mockImplementation(async (input) => {
      tries += 1
      if (tries > 1) return addSuggestion(input)
      await addSuggestion(half ? { ...input, quotes: [] } : input)
      throw new Error('fetch failed')
    })
  }
  const store = () => kit.repo.addSuggestion(newAnswer('i1'))

  it('takes an answer as it is that a try had stored whose reply got lost', async () => {
    const add = losesFirstReply(false)
    const made = await storeAnswer(kit.ctx, 'i1', store)
    expect(made?.id).toBe((await kit.repo.listSuggestions(kit.run.id))[0].id)
    expect(await stored()).toEqual([['i1', 1]])
    expect(add).toHaveBeenCalledTimes(1)
  })

  it('stores one anew that such a try had stored without its quotes', async () => {
    losesFirstReply(true)
    expect((await storeAnswer(kit.ctx, 'i1', store))?.quotes).toHaveLength(1)
    expect(await stored()).toEqual([['i1', 1]])
  })

  it('gives up after the last try', async () => {
    const add = vi.spyOn(kit.repo, 'addSuggestion').mockRejectedValue(new Error('fetch failed'))
    await expect(storeAnswer(kit.ctx, 'i1', store)).rejects.toThrow('fetch failed')
    expect(add).toHaveBeenCalledTimes(4)
  })
})

describe('dropCutShort', () => {
  const flagged = (type: FlagType) => [{ type, reason: 'It says so.' }]

  it.each<[string, SuggestedResult | null, Partial<NewSuggestion>, boolean]>([
    ['a "yes" without a quote or a mark', 'yes', { quotes: [] }, false],
    ['a "no" of that kind', 'no', { quotes: [] }, false],
    ['a "partially" of that kind, whatever else it is marked with', 'partially', { quotes: [], flags: flagged('low_confidence') }, false],
    ['one that is marked as having no quote', 'yes', { quotes: [], flags: flagged('missing_evidence') }, true],
    ['one with its quote', 'yes', {}, true],
    ['one that found no answer', null, { quotes: [] }, true],
    ["one about an item that doesn't apply", 'not_applicable', { quotes: [] }, true],
  ])('of the newest answer: %s', async (_what, suggestedResult, over, stays) => {
    await kit.repo.addSuggestion(newAnswer('i1', { suggestedResult, ...over }))
    const left = await dropCutShort(kit.ctx)
    expect(left.map((s) => s.itemId)).toEqual(stays ? ['i1'] : [])
    expect((await stored()).map(([id]) => id)).toEqual(stays ? ['i1'] : [])
  })

  it('leaves the older ones, which were stored to the end before the next one began', async () => {
    await kit.repo.addSuggestion(newAnswer('i1', { quotes: [] }))
    await kit.repo.addSuggestion(newAnswer('i2'))
    expect((await dropCutShort(kit.ctx)).map((s) => s.itemId)).toEqual(['i1', 'i2'])
  })
})

describe('a database that is away', () => {
  it('is asked again for a while, and then the run is left for later', async () => {
    const away = new Error('fetch failed')
    const read = vi.fn().mockRejectedValue(away)
    await expect(fromStore(kit.ctx, read)).rejects.toMatchObject({ constructor: StoreAway, cause: away })
    expect(read).toHaveBeenCalledTimes(4)
    await expect(fromStore(kit.ctx, async () => 'here again')).resolves.toBe('here again')
  })

  it('is told from a run that is gone', async () => {
    vi.spyOn(kit.repo, 'getRun').mockResolvedValue(null)
    await expect(fromStore(kit.ctx, vi.fn().mockRejectedValue(new Error('violates foreign key')))).rejects.toBeInstanceOf(RunGoneError)
  })

  it('leaves the run for later too when the progress could not be written', async () => {
    const state = { ...auditStateOf({ jobState: null }), sittings: 2 }
    await saveState(kit.ctx, state, { tokensUsed: 7 })
    expect(await kit.repo.getRun(kit.run.id)).toMatchObject({ jobState: { sittings: 2 }, tokensUsed: 7 })
    vi.spyOn(kit.repo, 'updateRun').mockRejectedValue(new Error('fetch failed'))
    await expect(saveState(kit.ctx, state)).rejects.toBeInstanceOf(StoreAway)
  })
})
