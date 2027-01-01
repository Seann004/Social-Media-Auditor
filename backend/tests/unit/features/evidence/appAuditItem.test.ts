import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  answerFromSavedScreens,
  auditMemoryOf,
  betterOf,
  isSettled,
  keepEarlierAnswer,
  whyNotAnswered,
  whyNotVisited,
  type AuditMemory,
} from '../../../../src/features/evidence/appAuditItem.js'
import type { Judgement } from '../../../../src/features/evidence/appJudge.js'
import type { AppSource, AppStep, NewAppChange, TestAccount } from '../../../../src/features/evidence/appTypes.js'
import type { NewSuggestion } from '../../../../src/features/evidence/repository.js'
import { createMeter } from '../../../../src/features/evidence/runnerShared.js'
import type { EvidenceRun, Suggestion } from '../../../../src/features/evidence/types.js'
import { PROJECT_ID } from '../../../fixtures/appWorld.js'
import type { ItemPlace } from '../../../../src/features/evidence/itemPlaceTypes.js'
import { answering, createJudgeKit, PRIVATE_ITEM, PRIVATE_TEXT, type JudgeKit } from '../../../fixtures/judgeKit.js'
import { finishedSaving, SAVED_APP, saveHelpPage, savePages, saveSweep } from '../../../fixtures/savedScreens.js'

/** One item of an audit, without the app: judged from saved screens, remembered and stored. The visits are in appAuditItem.visit.test.ts. */
const APP: AppSource = { id: 'app-1', projectId: PROJECT_ID, appUrl: `${SAVED_APP}/start`, loginDomains: [], sharedFromProjectId: null, updatedBy: null, updatedAt: '2026-01-01T00:00:00.000Z' }
const account = (id: string, label: string, over: Partial<TestAccount> = {}): TestAccount => ({
  id,
  projectId: PROJECT_ID,
  label,
  ageGroup: 'under_18',
  age: 15,
  loginName: `${id}@example.test`,
  passwordCiphertext: 'sealed',
  handles: [],
  untouched: false,
  connection: 'connected',
  connectionNote: null,
  connectionCheckedAt: null,
  passwordTriedAt: null,
  createdBy: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
})
const TEEN = account('acc-teen', 'Teen 15')
const ADULT = account('acc-adult', 'Adult 30', { ageGroup: 'adult', age: 30 })
const QUIET_TEXT = 'Quiet hours are on from nine in the evening.'
const PLENTY = 400_000

let kit: JudgeKit
let saving: EvidenceRun

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  kit = await createJudgeKit()
  saving = await finishedSaving(kit, { app: APP, who: [TEEN, ADULT] })
})
afterEach(() => vi.restoreAllMocks())

const memoryOf = (accounts: TestAccount[] = [TEEN, ADULT]): Promise<AuditMemory> => auditMemoryOf(kit.ctx, kit.appRepo, { source: APP, accounts }, 'TikTok')
const read = (memory: AuditMemory, cap = PLENTY, meter = createMeter()): Promise<Judgement> => answerFromSavedScreens(kit.ctx, PRIVATE_ITEM, memory, meter, cap)

describe('an item judged from the saved screens', () => {
  it('is answered with the screen that shows it, and no browser is opened', async () => {
    const [, privacy] = await savePages(kit, saving.id, TEEN, [{ at: '/settings/alerts', texts: [QUIET_TEXT] }, { at: '/settings/privacy', texts: [PRIVATE_TEXT] }])
    const judgement = await read(await memoryOf())
    expect(judgement).toMatchObject({ result: 'yes', verifiedAnswer: true, proven: true })
    expect(isSettled(judgement)).toBe(true)
    const stored = await judgement.store()
    expect(stored).toMatchObject({ runId: kit.run.id, itemId: PRIVATE_ITEM.id, source: 'app', suggestedResult: 'yes' })
    expect(stored?.quotes).toEqual([expect.objectContaining({ quoteText: PRIVATE_TEXT, verified: true, pageId: privacy.pageId })])
    expect(kit.browser).not.toHaveBeenCalled()
  })

  it('is judged knowing whose screens they are', async () => {
    await savePages(kit, saving.id, ADULT, [{ at: '/settings/privacy', texts: [PRIVATE_TEXT] }])
    await read(await memoryOf())
    const [asked] = kit.asked
    expect(asked.platform).toBe('TikTok')
    expect(asked.accounts).toEqual([
      { label: 'Teen 15', ageGroup: 'under_18', age: 15, untouched: false },
      { label: 'Adult 30', ageGroup: 'adult', age: 30, untouched: false },
    ])
    const sent = asked.passages.find((p) => p.text === PRIVATE_TEXT)
    expect(asked.passageSources?.get(sent?.id ?? '')).toEqual({ account: 'Adult 30', step: 1 })
  })

  it('finds the one screen that shows it among many', async () => {
    const others = Array.from({ length: 70 }, (_, i) => ({ at: `/settings/section-${i}`, texts: [`Section ${i}: choose a colour for your chat number ${i}.`] }))
    await savePages(kit, saving.id, TEEN, [{ at: '/settings/privacy', texts: [PRIVATE_TEXT] }, ...others])
    expect((await read(await memoryOf())).verifiedAnswer).toBe(true)
  })

  const PRIVACY_PLACE: ItemPlace = { group: 'look', part: 'privacy', needs: ['account'], measure: 'none', why: '', textHash: '' }
  it.each<[string, boolean, 'no' | null, (ItemPlace | null)?]>([
    ['is answered when every settings section of an account was opened and the official pages were read', true, 'no'],
    ['stays open when they were not', false, null],
    ['stays open for an item that is not sorted yet, whatever was opened', true, null, null],
  ])('a "no" because nothing was found %s', async (_what, isSwept, result, place = PRIVACY_PLACE) => {
    await savePages(kit, saving.id, TEEN, [{ at: '/settings/alerts', texts: [QUIET_TEXT] }])
    if (isSwept) {
      await saveSweep(kit, saving.id, TEEN, ['Alerts'])
      for (const n of [1, 2, 3]) await saveHelpPage(kit, saving.id, { at: `https://help.app.test/page-${n}`, texts: [`Help page ${n} is about colours.`] })
    }
    kit.judge.current = answering({ suggestedResult: 'no', notFoundAfterSearch: true }, [QUIET_TEXT])
    const judgement = await answerFromSavedScreens(kit.ctx, { ...PRIVATE_ITEM, place }, await memoryOf(), createMeter(), PLENTY)
    expect(judgement.result).toBe(result)
    expect(isSettled(judgement)).toBe(result !== null)
  })

  it('is judged with the help pages that were read when the screens were saved, and by this audit itself', async () => {
    const SAVED_HELP = 'A teenager can make the account private at any time.'
    const OWN_HELP = 'The account of a teenager starts private.'
    await savePages(kit, saving.id, TEEN, [{ at: '/settings/alerts', texts: [QUIET_TEXT] }])
    await saveHelpPage(kit, saving.id, { at: 'https://help.app.test/teens', texts: [SAVED_HELP] })
    await saveHelpPage(kit, kit.run.id, { at: 'https://help.app.test/start', texts: [OWN_HELP] })
    await read(await memoryOf())
    expect(kit.asked[0].passages.map((p) => p.text)).toEqual(expect.arrayContaining([SAVED_HELP, OWN_HELP]))
  })

  it("is asked about again after a reply without it, unless the audit's limit leaves no room for that", async () => {
    await savePages(kit, saving.id, TEEN, [{ at: '/settings/privacy', texts: [PRIVATE_TEXT] }])
    kit.judge.current = () => ({ results: [], missingItemIds: [PRIVATE_ITEM.id], tokensUsed: 700 })
    const memory = await memoryOf()
    const meter = createMeter()
    await read(memory, 1_000, meter)
    expect(kit.asked).toHaveLength(1)
    expect(meter.used()).toBe(700)
    await read(memory, PLENTY, meter)
    expect(kit.asked).toHaveLength(3)
    expect(meter.used()).toBe(2_100)
  })

  it.each<[Partial<Judgement>, boolean]>([
    [{ result: 'yes', verifiedAnswer: true }, true],
    [{ result: 'no', verifiedAnswer: true }, true],
    [{ result: 'not_applicable', verifiedAnswer: false }, true],
    [{ result: 'yes', verifiedAnswer: false }, false],
    [{ result: 'partially', verifiedAnswer: false, backed: true }, false],
    [{ result: null, verifiedAnswer: false }, false],
  ])('%o needs no visit: %s', (judgement, expected) => {
    expect(isSettled(judgement as Judgement)).toBe(expected)
  })
})

describe('what an audit remembers of its visits', () => {
  const VISITED = { at: '/filters', texts: [PRIVATE_TEXT] }
  const changeOf = (who: TestAccount, itemId: string): NewAppChange => ({
    runId: kit.run.id,
    itemId,
    accountId: who.id,
    accountLabel: who.label,
    pageUrl: `${SAVED_APP}/settings/privacy`,
    role: 'switch',
    control: 'Private account',
    before: 'off',
    after: 'on',
    saveControl: null,
  })
  const visited = (memory: AuditMemory): Array<[string | null, string | null]> => kept(memory.visited)
  const kept = (steps: readonly AppStep[]): Array<[string | null, string | null]> => steps.map((s) => [s.accountLabel, s.pageId])

  beforeEach(async () => {
    await savePages(kit, saving.id, TEEN, [{ at: '/settings/alerts', texts: [QUIET_TEXT] }])
  })

  it('are the screens it opened, which the items after it are judged from too', async () => {
    expect((await read(await memoryOf())).verifiedAnswer).toBe(false)
    const steps = await savePages(kit, kit.run.id, TEEN, [VISITED], 'i0')
    const memory = await memoryOf()
    expect(visited(memory)).toEqual(kept(steps))
    expect((await read(memory)).verifiedAnswer).toBe(true)
  })

  it('are none of an account on which the visit changed a setting, and still those of the other and of other visits', async () => {
    const earlier = await savePages(kit, kit.run.id, TEEN, [{ at: '/family', texts: ['Pair a parent account with a teen account.'] }], 'i2')
    await savePages(kit, kit.run.id, TEEN, [VISITED], 'i0')
    const adults = await savePages(kit, kit.run.id, ADULT, [{ at: '/find', texts: ['Find people you know.'] }], 'i0')
    await kit.appRepo.addChange(changeOf(TEEN, 'i0'))
    expect(visited(await memoryOf())).toEqual(kept([...earlier, ...adults]))
  })

  it.each(['refused', 'failed', 'blocked'] as const)('are none of a step that was %s', async (outcome) => {
    await savePages(kit, kit.run.id, TEEN, [{ ...VISITED, outcome }], 'i0')
    expect((await memoryOf()).visited).toEqual([])
  })

  it('hold one record per account that all its settings were opened', async () => {
    await saveSweep(kit, saving.id, TEEN, ['Alerts'])
    await saveSweep(kit, kit.run.id, TEEN, ['Alerts'], '/settings', 'i0')
    const first = await saveSweep(kit, kit.run.id, ADULT, ['Alerts'], '/settings', 'i0')
    await saveSweep(kit, kit.run.id, ADULT, ['Alerts'], '/settings', 'i2')
    expect(visited(await memoryOf())).toEqual(kept([first]))
  })

  it.each<[string, AppStep['action'], AppStep['outcome']]>([
    ['typed', { type: 'type', ref: 'e1', text: PRIVATE_TEXT }, 'done'],
    ['tried to type', { type: 'type', ref: 'e1', text: PRIVATE_TEXT }, 'failed'],
    ['tried to choose', { type: 'select', ref: 'e1', option: PRIVATE_TEXT }, 'refused'],
  ])('make no proof of a text the AI %s on one of them, also when the screens of that account are left out', async (_what, action, outcome) => {
    // The app shows the text back, such as among the last searches.
    await savePages(kit, kit.run.id, ADULT, [{ at: '/find', texts: [PRIVATE_TEXT] }], 'i2')
    expect((await read(await memoryOf())).verifiedAnswer).toBe(true)
    await savePages(kit, kit.run.id, TEEN, [{ at: '/find', action, outcome }], 'i0')
    await kit.appRepo.addChange(changeOf(TEEN, 'i0'))
    expect((await read(await memoryOf())).verifiedAnswer).toBe(false)
  })
})

/** A judgement as these rules see it: its answer, whether that was settled, and whether a quote of it was found. */
const judgementOf = (result: Judgement['result'], { verified = false, backed = verified }: { verified?: boolean; backed?: boolean } = {}): Judgement => {
  const judgement: Judgement = { result, verifiedAnswer: verified, backed, proven: false, store: async () => null, hold: async () => judgement }
  return judgement
}

describe('which of two judgements an item keeps: that of the saved screens, or that of the visit', () => {
  const PARTLY_FOUND = judgementOf('partially', { backed: true })
  const SHOWN: Judgement = { ...judgementOf('yes'), proof: [{ pageId: 'page-1', text: 'Private account' }] }
  it.each<[string, Judgement | null, Judgement | null, 'first' | 'second' | 'none']>([
    ['a yes or no of the visit whose quote was found', PARTLY_FOUND, judgementOf('no', { verified: true }), 'second'],
    ['a "not applicable" of the visit', PARTLY_FOUND, judgementOf('not_applicable'), 'second'],
    ['a "partially" of the visit whose quote was found', PARTLY_FOUND, judgementOf('partially', { backed: true }), 'second'],
    ['the first answer when no quote of the visit was found', PARTLY_FOUND, judgementOf('yes'), 'first'],
    ['the first answer when the visit gave none', judgementOf('yes'), judgementOf(null), 'first'],
    ["the visit's answer when only that has one", judgementOf(null), judgementOf('partially'), 'second'],
    ["the visit's reason when neither has an answer", judgementOf(null), judgementOf(null), 'second'],
    ['the first when the visit could not be judged', judgementOf(null), null, 'first'],
    ['the visit when the first is not known any more', null, judgementOf(null), 'second'],
    ['what a page showed, when the visit only found nothing', SHOWN, { ...judgementOf('no', { verified: true }), isByAbsence: true }, 'first'],
    ['the visit when that saw the opposite', SHOWN, judgementOf('no', { verified: true }), 'second'],
    ['nothing when there is none', null, null, 'none'],
  ])('%s', (_what, first, second, expected) => {
    expect(betterOf(first, second)).toBe({ first, second, none: null }[expected])
  })
})

describe('an answer that an earlier run gave the item', () => {
  const ADDED = "This shows in the app's code, not in the app."
  const EARLIER: Omit<NewSuggestion, 'runId'> = {
    projectId: PROJECT_ID,
    itemId: PRIVATE_ITEM.id,
    suggestedResult: 'yes',
    reason: 'The settings offered it in November.',
    confidence: 'high',
    flags: [],
    passageIdsSent: ['p-old'],
    source: 'app',
    quotes: [{ passageId: 'p-old', pageId: 'page-old', quoteText: 'Private account', verified: true, highlightScreenshotPath: 'shots/old.jpg' }],
  }
  const earlier = async (over: Partial<NewSuggestion> = {}): Promise<Suggestion> => {
    const run = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all', source: 'app' })
    return kit.repo.addSuggestion({ ...EARLIER, runId: run.id, ...over })
  }
  const judged = async (over: Parameters<typeof answering>[0]): Promise<Judgement> => {
    await savePages(kit, saving.id, TEEN, [{ at: '/settings/privacy', texts: [PRIVATE_TEXT] }])
    kit.judge.current = answering(over, over?.suggestedResult === null ? [] : [PRIVATE_TEXT])
    return read(await memoryOf())
  }
  const NO_ANSWER = { suggestedResult: null, evidenceSufficient: false, reason: 'No screen shows it.' }

  it('stays, as it was, when the audit found none', async () => {
    const old = await earlier()
    const stored = await keepEarlierAnswer(kit.ctx, await judged(NO_ANSWER), old, ADDED)
    const { id: _id, ...quote } = old.quotes[0]
    expect(stored).toMatchObject({ runId: kit.run.id, suggestedResult: 'yes', reason: old.reason, confidence: 'high', source: 'app', passageIdsSent: ['p-old'], originSuggestionId: old.id })
    expect(stored?.quotes).toEqual([expect.objectContaining(quote)])
    expect(await kit.repo.listSuggestions(kit.run.id)).toHaveLength(1)
  })

  it('still names the suggestion it was first, when it was kept before', async () => {
    const old = await earlier({ originSuggestionId: 'the-first' })
    expect((await keepEarlierAnswer(kit.ctx, await judged(NO_ANSWER), old, null))?.originSuggestionId).toBe('the-first')
  })

  it('gives way to an answer the audit found', async () => {
    const stored = await keepEarlierAnswer(kit.ctx, await judged({ suggestedResult: 'no', reason: 'It is gone.' }), await earlier(), null)
    expect(stored).toMatchObject({ suggestedResult: 'no', reason: 'It is gone.', originSuggestionId: null })
  })

  it.each<[string, () => Promise<Suggestion | undefined>]>([
    ['there is none', async () => undefined],
    ['it had no answer', () => earlier({ suggestedResult: null })],
    ['no quote of it was found', () => earlier({ quotes: [{ ...EARLIER.quotes[0], verified: false }] })],
    ['it had no quote', () => earlier({ quotes: [] })],
  ])("isn't kept when %s: the audit's reason is stored, with why it wasn't looked for", async (_what, given) => {
    const stored = await keepEarlierAnswer(kit.ctx, await judged(NO_ANSWER), await given(), ADDED)
    expect(stored).toMatchObject({ suggestedResult: null, reason: expect.stringMatching(new RegExp(`No screen shows it\\. ${ADDED}$`)), originSuggestionId: null })
  })

  it('is left out when the item was taken off the checklist meanwhile', async () => {
    const [old, judgement] = [await earlier(), await judged(NO_ANSWER)]
    vi.spyOn(kit.repo, 'addSuggestion').mockRejectedValue(new Error('no such item'))
    vi.spyOn(kit.ctx.deps.audit, 'listChecklistItems').mockResolvedValue([])
    expect(await keepEarlierAnswer(kit.ctx, judgement, old, null)).toBeNull()
  })
})

describe("why an item wasn't looked for in the app", () => {
  const DOCUMENTS = "This needs the provider's own records, which the app doesn't show."
  const CODE = "This shows in the app's code, not in the app."
  const NOWHERE = 'Nothing SafetyAudit can open would show this.'
  const inApp = { evidenceSource: 'product' } as const
  const inDocuments = { evidenceSource: 'documents' } as const

  it.each([
    [inDocuments, null, DOCUMENTS],
    [inDocuments, 'app', DOCUMENTS],
    [inDocuments, 'code', DOCUMENTS],
    [inApp, 'code', CODE],
    [inApp, 'neither', NOWHERE],
    [{}, 'code', CODE],
    [inApp, 'app', null],
    [inApp, 'both', null],
    [inApp, null, null],
    [{}, null, null],
  ] as const)('says so before any visit: %o that shows in %s', (item, kind, expected) => {
    expect(whyNotVisited(item, kind)).toBe(expected)
  })

  const VISITED_ONCE = { item: inApp, kind: null, connected: 2, usable: 1, isUnreadable: false, isCutOff: false, visits: 1 }
  const NOBODY = "No test account was connected, so this wasn't looked for in the app."
  const STOPPED = 'The app stopped the test accounts before this could be looked for.'
  const UNREADABLE = "The app's pages couldn't be read, so this wasn't looked for in the app."
  const CUT_OFF = 'Two visits to look for this were cut off.'
  const SERVER_STOPPED = "The server stopped several times while the app was open, so this wasn't looked for."
  it.each<[string, Partial<Parameters<typeof whyNotAnswered>[0]>, string | null]>([
    ['its evidence is in documents, whatever else', { item: inDocuments, connected: 0, usable: 0, visits: 2 }, DOCUMENTS],
    ['it shows in the code, whatever else', { kind: 'code', connected: 0, usable: 0, visits: 2 }, CODE],
    ['nothing would show it, whatever else', { kind: 'neither', connected: 0, usable: 0, visits: 2 }, NOWHERE],
    ['no account was connected', { connected: 0, usable: 0, visits: 0 }, NOBODY],
    ['the app stopped every account', { usable: 0 }, STOPPED],
    ['the app stopped every account after two visits', { usable: 0, visits: 2 }, STOPPED],
    ['no page of the app could be read', { usable: 0, isUnreadable: true }, UNREADABLE],
    ['the server kept stopping while the app was open', { isCutOff: true }, SERVER_STOPPED],
    ['the server kept stopping, and no account can be used now', { isCutOff: true, usable: 0 }, SERVER_STOPPED],
    ['the server kept stopping, also during both of its visits', { isCutOff: true, visits: 2 }, CUT_OFF],
    ['the server kept stopping, and no account was connected', { isCutOff: true, connected: 0, usable: 0 }, NOBODY],
    ['two visits were cut off', { visits: 2 }, CUT_OFF],
    ['it was looked for', {}, null],
  ])('%s', (_what, given, expected) => {
    expect(whyNotAnswered({ ...VISITED_ONCE, ...given })).toBe(expected)
  })
})
