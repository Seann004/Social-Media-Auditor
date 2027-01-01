import { describe, expect, it } from 'vitest'
import { filledText, isFilledByAi, provenance, responseAction, suggestionState, toAnswerStatus } from '../../../../src/features/evidence/state'
import type { DecisionView, SuggestedResult } from '../../../../src/features/evidence/types'

const suggestion = (id: string, suggestedResult: SuggestedResult | null) => ({ id, suggestedResult })

const decision = (over: Partial<DecisionView> = {}): DecisionView => ({
  id: 'd1',
  suggestionId: 's1',
  itemId: 'i1',
  userId: 'u1',
  decision: 'accepted',
  finalResult: 'compliant',
  overrideReason: null,
  origin: 'card',
  decidedAt: '2026-11-04T00:00:00Z',
  suggestedResult: 'yes',
  ...over,
})

describe('filledText', () => {
  it.each(['America/New_York', 'Asia/Kuala_Lumpur'])('names the day itself in %s', (zone) => {
    const before = process.env.TZ
    process.env.TZ = zone
    try {
      expect(filledText('2026-12-26')).toBe('Filled in by AI · 26 Dec')
    } finally {
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    }
  })
})

describe('toAnswerStatus', () => {
  it('maps the AI results to answer statuses', () => {
    expect(toAnswerStatus('yes')).toBe('compliant')
    expect(toAnswerStatus('no')).toBe('non_compliant')
    expect(toAnswerStatus('partially')).toBe('partially')
    expect(toAnswerStatus('not_applicable')).toBe('not_applicable')
  })
})

describe('suggestionState', () => {
  it('no_suggestion when there is no suggestion, or suggestedResult is null', () => {
    expect(suggestionState({ suggestion: null, decision: null, currentStatus: undefined })).toBe('no_suggestion')
    expect(suggestionState({ suggestion: suggestion('s1', null), decision: null, currentStatus: 'compliant' })).toBe('no_suggestion')
  })

  it('pending with no answer and no decision; needs_review and not_started count as no answer', () => {
    for (const currentStatus of [undefined, 'needs_review', 'not_started'] as const) {
      expect(suggestionState({ suggestion: suggestion('s1', 'yes'), decision: null, currentStatus })).toBe('pending')
    }
  })

  it('agrees / disagrees compare the AI result with the current answer', () => {
    const s = suggestion('s1', 'yes')
    expect(suggestionState({ suggestion: s, decision: null, currentStatus: 'compliant' })).toBe('agrees')
    expect(suggestionState({ suggestion: s, decision: null, currentStatus: 'non_compliant' })).toBe('disagrees')
  })

  it('accepted / overridden when the decision belongs to this suggestion', () => {
    const s = suggestion('s1', 'yes')
    expect(suggestionState({ suggestion: s, decision: decision(), currentStatus: 'compliant' })).toBe('accepted')
    const overridden = decision({ decision: 'overridden', finalResult: 'partially', overrideReason: 'x' })
    expect(suggestionState({ suggestion: s, decision: overridden, currentStatus: 'partially' })).toBe('overridden')
  })

  it('a decision on this suggestion stops counting once the answer is changed by hand (Flag, another answer)', () => {
    const s = suggestion('s1', 'yes')
    expect(suggestionState({ suggestion: s, decision: decision(), currentStatus: 'needs_review' })).toBe('pending')
    expect(suggestionState({ suggestion: s, decision: decision(), currentStatus: 'not_started' })).toBe('pending')
    expect(suggestionState({ suggestion: s, decision: decision(), currentStatus: 'non_compliant' })).toBe('disagrees')
    const overridden = decision({ decision: 'overridden', finalResult: 'partially', overrideReason: 'x' })
    expect(suggestionState({ suggestion: s, decision: overridden, currentStatus: 'needs_review' })).toBe('pending')
    expect(suggestionState({ suggestion: s, decision: overridden, currentStatus: 'compliant' })).toBe('agrees')
  })

  it('new_differs when the decision is from an older run and the new result differs', () => {
    const s = suggestion('s2', 'no')
    expect(suggestionState({ suggestion: s, decision: decision(), currentStatus: 'compliant' })).toBe('new_differs')
  })

  it('agrees when the decision is from an older run and the new result matches', () => {
    const s = suggestion('s2', 'yes')
    expect(suggestionState({ suggestion: s, decision: decision(), currentStatus: 'compliant' })).toBe('agrees')
  })
})

describe('responseAction', () => {
  const s = suggestion('s1', 'yes')

  it('needs_review always saves normally', () => {
    expect(responseAction({ suggestion: s, decision: null, currentStatus: 'compliant', clicked: 'needs_review' })).toEqual({ action: 'save' })
  })

  it('saves when there is no suggestion and no decision', () => {
    expect(responseAction({ suggestion: null, decision: null, currentStatus: undefined, clicked: 'compliant' })).toEqual({ action: 'save' })
    expect(responseAction({ suggestion: suggestion('s1', null), decision: null, currentStatus: undefined, clicked: 'compliant' })).toEqual({ action: 'save' })
  })

  it('saves when clicking the answer already chosen', () => {
    expect(responseAction({ suggestion: s, decision: decision(), currentStatus: 'compliant', clicked: 'compliant' })).toEqual({ action: 'save' })
  })

  it('decides also when the answer already chosen was given before the suggestion', () => {
    expect(responseAction({ suggestion: s, decision: null, currentStatus: 'compliant', clicked: 'compliant' })).toEqual({ action: 'accept', suggestionId: 's1' })
    expect(responseAction({ suggestion: s, decision: null, currentStatus: 'non_compliant', clicked: 'non_compliant' })).toEqual({ action: 'override', suggestionId: 's1' })
    const onAnOlderOne = decision({ suggestionId: 's0' })
    expect(responseAction({ suggestion: s, decision: onAnOlderOne, currentStatus: 'compliant', clicked: 'compliant' })).toEqual({ action: 'accept', suggestionId: 's1' })
  })

  it('accepts when clicking the AI result', () => {
    expect(responseAction({ suggestion: s, decision: null, currentStatus: undefined, clicked: 'compliant' })).toEqual({ action: 'accept', suggestionId: 's1' })
    expect(responseAction({ suggestion: s, decision: null, currentStatus: 'non_compliant', clicked: 'compliant' })).toEqual({ action: 'accept', suggestionId: 's1' })
  })

  it('accepts when going back to the AI result after an override', () => {
    const earlier = decision({ decision: 'overridden', finalResult: 'partially', overrideReason: 'r' })
    expect(responseAction({ suggestion: s, decision: earlier, currentStatus: 'partially', clicked: 'compliant' })).toEqual({ action: 'accept', suggestionId: 's1' })
  })

  it('overrides when clicking something else, with or without an earlier decision', () => {
    expect(responseAction({ suggestion: s, decision: null, currentStatus: undefined, clicked: 'partially' })).toEqual({ action: 'override', suggestionId: 's1' })
    expect(responseAction({ suggestion: s, decision: decision(), currentStatus: 'compliant', clicked: 'non_compliant' })).toEqual({ action: 'override', suggestionId: 's1' })
  })

  it('a null suggestion with an older decision still overrides, against the older suggestion', () => {
    const older = decision({ suggestionId: 's0' })
    expect(responseAction({ suggestion: null, decision: older, currentStatus: 'compliant', clicked: 'non_compliant' })).toEqual({ action: 'override', suggestionId: 's0' })
    expect(responseAction({ suggestion: suggestion('s1', null), decision: older, currentStatus: 'compliant', clicked: 'non_compliant' })).toEqual({ action: 'override', suggestionId: 's0' })
  })

  it('a null suggestion with an older decision accepts the older suggestion own result, never an override to it', () => {
    const older = decision({ suggestionId: 's0', suggestedResult: 'yes', decision: 'overridden', finalResult: 'partially', overrideReason: 'r' })
    expect(responseAction({ suggestion: null, decision: older, currentStatus: 'partially', clicked: 'compliant' })).toEqual({ action: 'accept', suggestionId: 's0' })
  })

  it('does not mutate its inputs', () => {
    const input = { suggestion: { ...s }, decision: decision(), currentStatus: 'compliant' as const, clicked: 'partially' as const }
    const copy = structuredClone(input)
    responseAction(input)
    expect(input).toEqual(copy)
  })
})

describe('an answer the AI filled in', () => {
  const s = suggestion('s1', 'yes')
  const mark = decision({ userId: null, origin: 'auto_fill' })
  const base = { suggestion: s, decision: mark, currentStatus: 'compliant' as const }

  it('is one that nobody has an answer of their own beside', () => {
    expect(isFilledByAi([{ filledByAi: true }])).toBe(true)
    expect(isFilledByAi([{ filledByAi: true }, {}])).toBe(false)
    expect(isFilledByAi([{}])).toBe(false)
    expect(isFilledByAi([])).toBe(false)
  })

  it('is neither pending nor accepted: it waits to be kept or changed', () => {
    expect(suggestionState({ ...base, isFilled: true })).toBe('filled')
    expect(suggestionState({ ...base, suggestion: suggestion('s2', null), isFilled: true })).toBe('filled')
  })

  it('stops counting as decided once the answer is a person\'s', () => {
    expect(suggestionState(base)).toBe('agrees')
    expect(suggestionState({ ...base, currentStatus: 'non_compliant' })).toBe('disagrees')
    expect(provenance(base)).toEqual({ kind: 'manual' })
  })

  it('is kept by clicking the same answer, and changed by clicking another', () => {
    expect(responseAction({ ...base, isFilled: true, clicked: 'compliant' })).toEqual({ action: 'accept', suggestionId: 's1' })
    expect(responseAction({ ...base, isFilled: true, clicked: 'partially' })).toEqual({ action: 'override', suggestionId: 's1' })
    expect(responseAction({ ...base, isFilled: true, clicked: 'needs_review' })).toEqual({ action: 'save' })
  })

  it('is kept through the suggestion it came from when the newest one has no result', () => {
    const newest = suggestion('s2', null)
    expect(responseAction({ ...base, suggestion: newest, isFilled: true, clicked: 'compliant' })).toEqual({ action: 'accept', suggestionId: 's1' })
  })
})

describe('provenance', () => {
  it('is manual when no decision exists, or the answer no longer equals the decision', () => {
    expect(provenance({ decision: null, currentStatus: 'compliant' })).toEqual({ kind: 'manual' })
    expect(provenance({ decision: decision(), currentStatus: 'non_compliant' })).toEqual({ kind: 'manual' })
    expect(provenance({ decision: decision(), currentStatus: undefined })).toEqual({ kind: 'manual' })
  })

  it('is accepted, carrying the suggested result', () => {
    expect(provenance({ decision: decision(), currentStatus: 'compliant' })).toEqual({ kind: 'accepted', suggested: 'yes' })
  })

  it('is overridden, carrying suggested, final and reason', () => {
    const d = decision({ decision: 'overridden', finalResult: 'partially', overrideReason: 'Policy is in a PDF' })
    expect(provenance({ decision: d, currentStatus: 'partially' })).toEqual({
      kind: 'overridden',
      suggested: 'yes',
      final: 'partially',
      reason: 'Policy is in a PDF',
    })
  })
})
