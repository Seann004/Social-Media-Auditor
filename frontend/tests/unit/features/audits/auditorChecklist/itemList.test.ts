import { describe, expect, it } from 'vitest'
import {
  countsAsAnswered, entriesFor, filterCounts, groupBySection, inListOrder, lineMark, nextUnanswered, sectionOrder, visibleFilters,
} from '../../../../../src/features/audits/auditorChecklist/itemList'
import type { ListEntry } from '../../../../../src/features/audits/auditorChecklist/itemList'
import type { ChecklistItem } from '../../../../../src/types'

const item = (id: string, category = 'Privacy', guidelineId = 'g1'): ChecklistItem => ({ id, guidelineId, category, text: `Text ${id}`, severity: 'major' })
const entry = (id: string, over: Partial<ListEntry> = {}): ListEntry => ({
  item: item(id), status: undefined, isAnswered: false, isSentBack: false, hasEarlierAnswer: false,
  isFlaggedByAi: false, isFilledByAi: false, suggested: null, ...over,
})
const answered = (id: string, over: Partial<ListEntry> = {}) => entry(id, { status: 'compliant', isAnswered: true, ...over })
const ids = (entries: readonly ListEntry[]) => entries.map((e) => e.item.id)

describe('countsAsAnswered', () => {
  it('is false with no answer or an answer not started', () => {
    expect(countsAsAnswered(undefined, false)).toBe(false)
    expect(countsAsAnswered({ status: 'not_started' }, true)).toBe(false)
  })
  it('counts a flag only in a divided project', () => {
    expect(countsAsAnswered({ status: 'needs_review' }, true)).toBe(true)
    expect(countsAsAnswered({ status: 'needs_review' }, false)).toBe(false)
  })
  it('leaves out an answer the AI filled in only in a divided project', () => {
    expect(countsAsAnswered({ status: 'compliant', filledByAi: true }, true)).toBe(false)
    expect(countsAsAnswered({ status: 'compliant', filledByAi: true }, false)).toBe(true)
  })
})

describe('the filter', () => {
  const list = [
    answered('a'),
    entry('b'),
    answered('c', { status: 'needs_review' }),
    entry('d', { isSentBack: true }),
    entry('e', { hasEarlierAnswer: true }),
    entry('f', { isFlaggedByAi: true }),
    answered('g', { isFilledByAi: true }),
  ]
  it.each([
    ['all', ['a', 'b', 'c', 'd', 'e', 'f', 'g']],
    ['unanswered', ['b', 'd', 'e', 'f']],
    ['flagged', ['c']],
    ['earlier', ['e']],
    ['ai_flagged', ['f']],
    ['ai_filled', ['g']],
  ] as const)('%s shows its items and counts them', (filter, expected) => {
    expect(ids(entriesFor(list, filter))).toEqual(expected)
    expect(filterCounts(list)[filter]).toBe(expected.length)
  })
  it('hides the choices with no items, except All, Not answered and the chosen one', () => {
    const counts = filterCounts([answered('a')])
    expect(visibleFilters(counts, 'all')).toEqual(['all', 'unanswered'])
    expect(visibleFilters(counts, 'flagged')).toEqual(['all', 'unanswered', 'flagged'])
  })
})

describe('the mark on a line', () => {
  it('puts sent back before flagged, then the answer, then the suggestion, then nothing', () => {
    expect(lineMark(entry('a', { status: 'needs_review', isSentBack: true, suggested: 'yes' }))).toEqual({ kind: 'sent_back', label: 'Sent back' })
    expect(lineMark(entry('a', { status: 'needs_review', suggested: 'yes' }))).toEqual({ kind: 'flagged', label: 'Flagged' })
    expect(lineMark(answered('a', { status: 'non_compliant', suggested: 'yes' }))).toEqual({ kind: 'answer', label: 'No', status: 'non_compliant' })
    expect(lineMark(entry('a', { suggested: 'partially' }))).toEqual({ kind: 'suggestion', label: 'AI: Partially' })
    expect(lineMark(entry('a'))).toBeNull()
  })
})

describe('the next item without an answer', () => {
  const g1 = [answered('a'), entry('b'), entry('c')]
  it('is the next one in the same section', () => {
    expect(nextUnanswered(g1, 'b')?.item.id).toBe('c')
  })
  it('goes on into the next section and the next guideline', () => {
    const section = entry('d', { item: item('d', 'Safety') })
    const guideline = entry('e', { item: item('e', 'Privacy', 'g2') })
    expect(nextUnanswered([entry('a'), answered('b'), section], 'a')).toBe(section)
    expect(nextUnanswered([entry('a'), answered('b'), guideline], 'a')).toBe(guideline)
  })
  it('goes back round to an earlier one', () => {
    expect(nextUnanswered([entry('a'), answered('b'), entry('c')], 'c')?.item.id).toBe('a')
  })
  it('is none when only the current one, or nothing, is left', () => {
    expect(nextUnanswered([answered('a'), entry('b')], 'b')).toBeNull()
    expect(nextUnanswered([answered('a'), answered('b')], 'a')).toBeNull()
  })
  it('is the first one when no item is open', () => {
    expect(nextUnanswered(g1, null)?.item.id).toBe('b')
  })
})

describe('the order of the list', () => {
  const places = [{ guidelineId: 'g1', category: 'Privacy' }, { guidelineId: 'g1', category: 'Safety' }, { guidelineId: 'g2', category: 'Privacy' }]
  it('follows the sections, keeps the order inside each, and leaves out a section that is not listed', () => {
    const items = [item('x', 'Privacy', 'g2'), item('s', 'Safety'), item('p1'), item('off', 'Ads'), item('p2')]
    expect(inListOrder(items, places).map((i) => i.id)).toEqual(['p1', 'p2', 's', 'x'])
  })
  it('keeps sections of the same group together, as the list of sections does', () => {
    const of = (category: string) => ({ guidelineId: 'g1', category })
    expect(sectionOrder([of('A > 1'), of('B'), of('A > 2')]).map((s) => s.category)).toEqual(['A > 1', 'A > 2', 'B'])
  })
  it('groups by section, keeping the same section name of two guidelines apart', () => {
    const groups = groupBySection([entry('p'), entry('s', { item: item('s', 'Safety') }), entry('x', { item: item('x', 'Privacy', 'g2') })])
    expect(groups.map((g) => [g.guidelineId, g.category, ids(g.entries)])).toEqual([
      ['g1', 'Privacy', ['p']], ['g1', 'Safety', ['s']], ['g2', 'Privacy', ['x']],
    ])
  })
})
