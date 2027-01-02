import { describe, expect, it } from 'vitest'
import type { AppMap, MapPage } from '../../../../src/features/evidence/appMap.js'
import type { ItemPlace } from '../../../../src/features/evidence/itemPlaceTypes.js'
import { decideResult, findingOfParts, partsNote, placeIsComplete, type DecisionInput, type PlaceState } from '../../../../src/features/evidence/resultRule.js'

/** The fixed rule that turns what the AI found into one of the four results. No AI. */
const WHOLE: PlaceState = { isComplete: true, missing: [] }
const input = (over: Partial<DecisionInput> = {}): DecisionInput => ({ finding: 'shown', hasProof: true, absenceMeans: 'no', place: WHOLE, isPlatformWord: false, ...over })

describe('the result', () => {
  it.each([
    ['shown', 'yes'],
    ['partly_shown', 'partially'],
    ['opposite_shown', 'no'],
  ] as const)('of what a page %s, word for word, is %s', (finding, result) => {
    expect(decideResult(input({ finding }))).toMatchObject({ result, basis: 'proof' })
  })

  it.each(['shown', 'partly_shown', 'opposite_shown', 'feature_absent'] as const)('is open when the quote for "%s" is not on the page', (finding) => {
    const { result, basis, reason } = decideResult(input({ finding, hasProof: false }))
    expect([result, basis]).toEqual([null, 'none'])
    expect(reason).toMatch(/quote/i)
  })

  it.each(['no', 'yes', 'not_applicable'] as const)('of something found nowhere is what its absence means for the question: %s', (absenceMeans) => {
    expect(decideResult(input({ finding: 'not_found', hasProof: false, absenceMeans }))).toMatchObject({ result: absenceMeans, basis: 'absence' })
  })

  it('is open when nothing was found but its place was not opened to the end, and names what is missing', () => {
    const place = { isComplete: false, missing: ['the sign-up screens'] }
    const { result, reason } = decideResult(input({ finding: 'not_found', hasProof: false, place }))
    expect(result).toBeNull()
    expect(reason).toContain('the sign-up screens')
  })

  it('of a feature that a page says is not there needs no full search', () => {
    const place = { isComplete: false, missing: ['the settings'] }
    expect(decideResult(input({ finding: 'feature_absent', absenceMeans: 'not_applicable', place }))).toMatchObject({ result: 'not_applicable', basis: 'proof' })
  })

  it('is open when the AI is unsure', () => {
    expect(decideResult(input({ finding: 'unclear' }))).toMatchObject({ result: null, basis: 'none' })
  })

  it("rests on the platform's word when only that can answer the item", () => {
    expect(decideResult(input({ isPlatformWord: true }))).toMatchObject({ result: 'yes', basis: 'platform_word' })
  })

  it("is never made from silence when only the platform's word can answer the item", () => {
    expect(decideResult(input({ finding: 'not_found', hasProof: false, isPlatformWord: true })).result).toBeNull()
  })
})

describe('what the parts of an item come to', () => {
  const parts = (...shown: ('yes' | 'in_part' | 'missing' | 'not_seen')[]) => shown.map((s, i) => ({ part: `part ${i + 1}`, shown: s }))

  it.each([
    ['every part is shown', parts('yes', 'yes'), 'shown'],
    ['one of two parts is missing', parts('yes', 'missing'), 'partly_shown'],
    ['one of two parts was never seen', parts('yes', 'not_seen'), 'unclear'],
    ['one part is missing and another was never seen', parts('yes', 'missing', 'not_seen'), 'partly_shown'],
    ['its only part is shown for a narrower case', parts('in_part'), 'partly_shown'],
    ['no part is shown', parts('missing', 'not_seen'), 'unclear'],
    ['the AI named no parts', [], 'shown'],
  ] as const)('is, of something called shown, when %s: %s', (_what, given, finding) => {
    expect(findingOfParts('shown', given, true, false)).toBe(finding)
  })

  it('counts a part that was not seen as missing once everything was opened where it would show', () => {
    expect(findingOfParts('shown', parts('yes', 'not_seen'), true, true)).toBe('partly_shown')
  })

  it('does not call something partly shown when the other part was only never seen', () => {
    expect(findingOfParts('partly_shown', parts('yes', 'not_seen'), true, false)).toBe('unclear')
    expect(findingOfParts('partly_shown', parts('yes', 'missing'), true, false)).toBe('partly_shown')
    expect(findingOfParts('partly_shown', [], true, false)).toBe('partly_shown')
  })

  it('tells a part that is missing from one that was not checked', () => {
    const named = [{ part: 'a lock', shown: 'yes' }, { part: 'a timer', shown: 'missing' }, { part: 'a bell.', shown: 'in_part' }, { part: 'a key', shown: 'not_seen' }] as const
    expect(partsNote(named, false)).toBe('Missing: a timer. Shown only in part: a bell. Not checked: a key.')
    expect(partsNote(named, true)).toBe('Missing: a timer. Shown only in part: a bell. Not found, after everything there was opened: a key.')
    expect(partsNote([named[0]], false)).toBeUndefined()
  })

  it.each(['opposite_shown', 'feature_absent', 'not_found', 'unclear'] as const)('leaves "%s" as it is', (finding) => {
    expect(findingOfParts(finding, parts('yes', 'missing'), false, false)).toBe(finding)
  })

  it.each([
    ['a part is shown and something is quoted', parts('yes', 'missing'), true, 'partly_shown'],
    ['a part is shown, but nothing is quoted', parts('yes', 'missing'), false, 'unclear'],
    ['something near it is all there is', parts('in_part', 'in_part'), true, 'unclear'],
  ] as const)('is, of something called unclear, when %s: %s', (_what, given, isQuoted, finding) => {
    expect(findingOfParts('unclear', given, isQuoted, false)).toBe(finding)
  })
})

const page = (kind: MapPage['kind'], n: number): MapPage => ({ pageId: `${kind}-${n}`, kind, title: `${kind} ${n}`, url: '', account: null, savedAt: '', screenshotPath: null, passages: [] })
const official = [page('help', 1), page('help', 2), page('policy', 1)]
const sweep = (account: string) => ({ account, passage: { id: 's', pageId: 'p', position: 0, kind: 'text' as const, text: 'Every settings section found was opened.' } })
const place = (over: Partial<ItemPlace> = {}): ItemPlace => ({ group: 'look', part: 'privacy', needs: ['account'], measure: 'none', why: '', textHash: '', ...over })
const TEEN = { label: 'Teen 15', ageGroup: 'under_18' as const }
const ADULT = { label: 'Adult 30', ageGroup: 'adult' as const }
const map = (over: Partial<AppMap> = {}): AppMap => ({ pages: official, sweeps: [sweep('Teen 15')], ...over })
const state = (over: Partial<Parameters<typeof placeIsComplete>[0]> = {}): PlaceState =>
  placeIsComplete({ map: map(), place: place(), accounts: [TEEN, ADULT], leftOut: [], isStopped: false, ...over })

describe('whether an item can be missing from a place', () => {
  it('is so when all settings were opened, the official pages were read and nothing was left out', () => {
    expect(state()).toEqual({ isComplete: true, missing: [] })
  })

  it.each<[string, Parameters<typeof state>[0], RegExp]>([
    ['the settings were not all opened', { map: map({ sweeps: [] }) }, /settings/],
    ['too few official pages were read', { map: map({ pages: official.slice(0, 2) }) }, /official pages/],
    ['pages were left out', { leftOut: [page('screen', 9)] }, /screen 9/],
    ['the check was stopped', { isStopped: true }, /stopped/],
    ['the item is about sign-up', { place: place({ needs: ['signup'] }) }, /sign-up/],
    ['the item is about deleting an account', { place: place({ needs: ['account', 'delete'] }) }, /deletion/],
    ["only an adult's settings were opened for an item about a child", { map: map({ sweeps: [sweep('Adult 30')] }), place: place({ needs: ['child', 'fresh'] }) }, /under 18/],
  ])('is not so when %s', (_what, over, names) => {
    const { isComplete, missing } = state(over)
    expect(isComplete).toBe(false)
    expect(missing.join(', ')).toMatch(names)
  })

  it('needs no settings for an item about public pages', () => {
    expect(state({ map: map({ sweeps: [] }), place: place({ group: 'public', needs: [] }) }).isComplete).toBe(true)
  })

  it.each<[string, ItemPlace | null]>([
    ['an item that is not sorted yet', null],
    ['an item without a known part', place({ part: null })],
    ["the company's documents", place({ group: 'documents', needs: [] })],
    ["the app's code", place({ group: 'code', needs: [] })],
    ['another device', place({ group: 'device', needs: [] })],
    ['something that has to happen first', place({ group: 'event', needs: [] })],
    ...['chat', 'post', 'feed', 'report', 'help', 'signup', 'signedout', 'product'].map((part): [string, ItemPlace] => [`the part "${part}"`, place({ part })]),
  ])('is not so for %s: opening the settings says nothing about it', (_what, at) => {
    const { isComplete, missing } = state({ place: at })
    expect(isComplete).toBe(false)
    expect(missing).toHaveLength(1)
  })

  it('names a screen once, however often the item asks for it', () => {
    expect(state({ place: place({ part: 'signup', needs: ['signup'] }) }).missing).toEqual(['the sign-up screens'])
  })
})
