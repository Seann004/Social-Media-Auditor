import { describe, expect, it } from 'vitest'
import type { AssessedItem } from '../../../../src/features/evidence/assess.js'
import { draftQuotes, isProvenAnswer, type Round } from '../../../../src/features/evidence/runnerAssess.js'
import type { Passage } from '../../../../src/features/evidence/types.js'

/** A quote counts against the slice the AI names, or failing that another slice of the same page; never another page. */
const passage = (id: string, pageId: string, position: number, text: string): Passage => ({ id, pageId, position, kind: 'text', text })

const SLICE_1 = passage('p1', 'settings', 1, 'Manage account Privacy Private account With a private account, only users you approve can follow you.')
const SLICE_2 = passage('p2', 'settings', 2, 'Family Pairing Family Pairing allows you to customize your teen\'s TikTok settings for a safer experience.')
const SLICE_3 = passage('p3', 'settings', 3, 'Family Pairing allows you to customize your teen\'s TikTok settings for a safer experience. Accessibility')
const OTHER_PAGE = passage('q1', 'help', 1, 'Family Pairing allows you to customize your teen\'s TikTok settings for a safer experience.')
const QUOTE = "Family Pairing allows you to customize your teen's TikTok settings for a safer experience."

const result = (passageId: string | null, text = QUOTE): AssessedItem => ({
  itemId: 'i1',
  suggestedResult: null,
  reason: 'r',
  quotes: [{ passageId, text }],
  evidenceSufficient: false,
  conflicting: false,
  webAssessable: true,
  confidence: 'high',
  notFoundAfterSearch: false,
})
const ROUND: Round = { selected: [], found: new Map(), results: [] }
const sentOf = (...passages: Passage[]) => new Map(passages.map((p) => [p.id, p]))

describe('draftQuotes', () => {
  it('verifies a quote the AI tied to the wrong slice of the right page, and ties it to the slice that holds it', () => {
    const [draft] = draftQuotes(result('p1'), sentOf(SLICE_1, SLICE_2), ROUND)
    expect(draft).toMatchObject({ verified: true, passage: SLICE_2 })
  })

  it('never moves a quote to another page', () => {
    const [draft] = draftQuotes(result('p1'), sentOf(SLICE_1, OTHER_PAGE), ROUND)
    expect(draft).toMatchObject({ verified: false, passage: SLICE_1 })
  })

  it('leaves a quote that is on no page unverified', () => {
    const [draft] = draftQuotes(result('p1', 'Teen accounts are private by default for everyone.'), sentOf(SLICE_1, SLICE_2), ROUND)
    expect(draft.verified).toBe(false)
  })

  it('ties a quote found in two slices to the first of them', () => {
    const [draft] = draftQuotes(result('p1'), sentOf(SLICE_3, SLICE_1, SLICE_2), ROUND)
    expect(draft).toMatchObject({ verified: true, passage: SLICE_2 })
  })

  it('still verifies a quote in the slice it names', () => {
    const [draft] = draftQuotes(result('p2'), sentOf(SLICE_1, SLICE_2), ROUND)
    expect(draft).toMatchObject({ verified: true, passage: SLICE_2 })
  })
})

/** Only a proven answer may be filled in without a person. */
describe('isProvenAnswer', () => {
  const roundWith = (over: Partial<AssessedItem>): Round => ({
    selected: [SLICE_2],
    found: new Map([['i1', 1]]),
    results: [{ ...result('p2'), suggestedResult: 'yes', evidenceSufficient: true, secondCheckAgreed: true, ...over }],
  })
  const isProven = (over: Partial<AssessedItem>): boolean => isProvenAnswer(roundWith(over), { platform: 'TikTok', pages: new Map(), failedPages: [], source: 'app' }, 'i1')

  it.each<[string, Partial<AssessedItem>, boolean]>([
    ['a yes whose quote was found', {}, true],
    ['a no whose quote was found', { suggestedResult: 'no' }, true],
    ['a partially, though a second check agreed', { suggestedResult: 'partially' }, false],
    ['an item that does not apply', { suggestedResult: 'not_applicable' }, false],
    ['a yes without a quote', { quotes: [] }, false],
    ['a yes with one quote that was not found', { quotes: [{ passageId: 'p2', text: QUOTE }, { passageId: 'p2', text: 'Not on any page.' }] }, false],
    ['a yes nobody checked again', { secondCheckAgreed: undefined }, false],
  ])('%s: %#', (_what, over, expected) => {
    expect(isProven(over)).toBe(expected)
  })
})
