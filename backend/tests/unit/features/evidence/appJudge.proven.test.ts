import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_NO_STEPS_REASON, judgeRound, type JudgeInput, type Judgement } from '../../../../src/features/evidence/appJudge.js'
import type { AppStep } from '../../../../src/features/evidence/appTypes.js'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { createMeter } from '../../../../src/features/evidence/runnerShared.js'
import { answering, createJudgeKit, PRIVATE_ITEM, PRIVATE_TEXT, type JudgeKit } from '../../../fixtures/judgeKit.js'
import { savePages, saveSweep } from '../../../fixtures/savedScreens.js'

/** Which answers an audit may fill in by itself: those of a judgement that is proven. */
const TEEN = { id: 'acc-teen', label: 'Teen 15' }
const ON_NO_PAGE = 'Nobody else can find the account.'

let kit: JudgeKit
let screens: AppStep[]

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  kit = await createJudgeKit()
  screens = await savePages(kit, kit.run.id, TEEN, [{ at: '/settings/privacy', texts: [PRIVATE_TEXT] }])
})
afterEach(() => vi.restoreAllMocks())

const judge = (over: Partial<JudgeInput> = {}): Promise<Judgement> =>
  judgeRound(kit.ctx, { item: PRIVATE_ITEM, platform: 'TikTok', steps: [], evidenceSteps: [], stoppedBy: null, meter: createMeter(), highlighter: null, earlierSteps: screens, ...over })

describe('whether an answer is proven', () => {
  it.each(['yes', 'no'] as const)('is so for a "%s" whose every quote was found, that the second check agreed with, and that carries no mark', async (suggestedResult) => {
    kit.judge.current = answering({ suggestedResult })
    const judgement = await judge()
    expect(judgement).toMatchObject({ result: suggestedResult, verifiedAnswer: true, proven: true })
    expect((await judgement.store())?.flags).toEqual([])
  })

  it('stays so once its close-ups are taken', async () => {
    expect((await (await judge()).hold()).proven).toBe(true)
  })

  const ABOUT_DEFAULT: AssessItem = { ...PRIVATE_ITEM, text: 'Is the account private by default?' }
  it.each<[string, () => Partial<JudgeInput> | void]>([
    ['a "partially"', () => void (kit.judge.current = answering({ suggestedResult: 'partially' }))],
    ['an answer without a quote', () => void (kit.judge.current = answering({}, []))],
    ["an answer with one of two quotes on no page", () => void (kit.judge.current = answering({}, [PRIVATE_TEXT, ON_NO_PAGE]))],
    ['an answer while the second check is switched off', () => void (kit.secondCheck.current = null)],
    [
      'an answer whose second check failed',
      () =>
        void (kit.secondCheck.current = async () => {
          throw new Error('the AI is down')
        }),
    ],
    ["an answer whose second check gave a reply nobody could read", () => void (kit.secondCheck.current = async () => ({ supported: true, isUnread: true, tokensUsed: 10 }))],
    ['an answer the second check disagrees with', () => void (kit.secondCheck.current = async () => ({ supported: false, tokensUsed: 10 }))],
    ['an answer about a default setting', () => ({ item: ABOUT_DEFAULT })],
    ['an answer the AI is unsure of', () => void (kit.judge.current = answering({ confidence: 'low' }))],
    ['an answer on too little evidence', () => void (kit.judge.current = answering({ evidenceSufficient: false }))],
    ['an answer on pages that contradict each other', () => void (kit.judge.current = answering({ conflicting: true }))],
    ['an answer of a check that a page stopped', () => ({ stoppedBy: { url: 'https://www.app.test/check', detail: 'The page asks to prove the visitor is human.' } })],
    ['a "not applicable"', () => void (kit.judge.current = answering({ suggestedResult: 'not_applicable' }))],
    ['no answer', () => void (kit.judge.current = answering({ suggestedResult: null, evidenceSufficient: false }, []))],
    ['an item the AI left out', () => void (kit.judge.current = () => ({ results: [], missingItemIds: [PRIVATE_ITEM.id], tokensUsed: 100 }))],
    ['an item without any page', () => ({ earlierSteps: [] })],
  ])('is not so for %s', async (_what, given) => {
    const judgement = await judge(given() ?? {})
    expect(judgement.proven).toBe(false)
    expect((await judgement.hold()).proven).toBe(false)
  })

  it('is not so for a "no" because nothing was found, though every settings section was opened', async () => {
    const sweep = await saveSweep(kit, kit.run.id, TEEN, ['Privacy'])
    kit.judge.current = answering({ suggestedResult: 'no', notFoundAfterSearch: true })
    const judgement = await judge({ earlierSteps: [sweep, ...screens] })
    expect(judgement).toMatchObject({ result: 'no', verifiedAnswer: true, proven: false })
    expect((await judgement.store())?.flags.map((f) => f.type)).toEqual(['not_found_after_search'])
  })
})

describe('whether an answer rests on something seen', () => {
  it.each<[string, boolean, () => void]>([
    ['a yes with a quote on a page', true, () => undefined],
    ['a "partially" with one of two quotes on a page', true, () => void (kit.judge.current = answering({ suggestedResult: 'partially' }, [PRIVATE_TEXT, ON_NO_PAGE]))],
    ['a "partially" whose quote is on no page', false, () => void (kit.judge.current = answering({ suggestedResult: 'partially' }, [ON_NO_PAGE]))],
    ['a "partially" without a quote', false, () => void (kit.judge.current = answering({ suggestedResult: 'partially' }, []))],
    ['no answer, though it quotes a page', false, () => void (kit.judge.current = answering({ suggestedResult: null, evidenceSufficient: false }))],
    ['a yes the second check disagrees with', false, () => void (kit.secondCheck.current = async () => ({ supported: false, tokensUsed: 10 }))],
  ])('%s: %s', async (_what, expected, given) => {
    given()
    const judgement = await judge()
    expect(judgement.backed).toBe(expected)
    expect((await judgement.hold()).backed).toBe(expected)
  })

  it('is not so without any page', async () => {
    expect((await judge({ earlierSteps: [] })).backed).toBe(false)
  })
})

describe("what SafetyAudit adds to the AI's reason", () => {
  const ADDED = "This shows in the app's code, not in the app."

  it('comes after it, and leaves the marks as they are', async () => {
    kit.judge.current = answering({ suggestedResult: null, evidenceSufficient: false, reason: 'No screen tells how it is stored.' }, [])
    const stored = await (await judge()).store(ADDED)
    expect(stored?.reason).toBe(`No screen tells how it is stored. ${ADDED}`)
    expect(stored?.flags).toEqual([{ type: 'missing_evidence', reason: 'No screen tells how it is stored.' }])
  })

  it('comes after the reason of an item without any page', async () => {
    const stored = await (await judge({ earlierSteps: [] })).store(ADDED)
    expect(stored).toMatchObject({ suggestedResult: null, reason: `${APP_NO_STEPS_REASON} ${ADDED}` })
  })

  it.each([
    ['a reason that ends without a full stop', 'No screen tells', `No screen tells. ${ADDED}`],
    ['a reason with blanks around it', ' No screen tells.  ', `No screen tells. ${ADDED}`],
    ['no reason', '  ', ADDED],
  ])('makes a sentence of its own after %s', async (_what, reason, expected) => {
    kit.judge.current = answering({ suggestedResult: null, evidenceSufficient: false, reason }, [])
    expect((await (await judge()).store(ADDED))?.reason).toBe(expected)
  })

  it('is left out when there is nothing to add', async () => {
    expect((await (await judge()).store())?.reason).toBe('The privacy settings offer a private account.')
  })

  it('is taken by a judgement whose close-ups were taken before', async () => {
    const held = await (await judge()).hold()
    expect((await held.store(ADDED))?.reason).toBe(`The privacy settings offer a private account. ${ADDED}`)
  })
})

describe('what the AI typed elsewhere in the run', () => {
  const typedIn = (step: AppStep): AppStep => ({ ...step, id: 'typed', pageId: null, action: { type: 'type', ref: 'e3', text: 'only approved followers can see your posts' } })

  it("proves nothing on a page that repeats it, though the typing's own page isn't among those judged", async () => {
    expect((await judge()).verifiedAnswer).toBe(true)
    expect(await judge({ otherSteps: [typedIn(screens[0])] })).toMatchObject({ verifiedAnswer: false, proven: false })
  })
})
