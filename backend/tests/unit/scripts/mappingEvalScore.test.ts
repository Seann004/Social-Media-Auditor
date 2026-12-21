import { describe, expect, it } from 'vitest'
import {
  agreementOf,
  answersOf,
  orientPredictions,
  parseCell,
  parseCsv,
  readSheet,
  reportOf,
  scoreLinks,
  sheetCodes,
  sheetRows,
  toCsv,
  SHEET_HEADER,
  type Prediction,
} from '../../../scripts/mappingEvalScore.js'

const codes = new Map([['b-1', 'b1'], ['b-2', 'b2'], ['b-3', 'b3']])

function sheet(rows: [string, string, string, string][]) {
  return [SHEET_HEADER, ...rows.map(([id, sean, dennis, agreed]) => [id, id.toUpperCase(), 'Cat', 'Text', sean, dennis, agreed, ''])]
}

describe('csv', () => {
  it('reads back what it writes, with quotes, commas and new lines', () => {
    const rows = [['id', 'text'], ['1', 'says "hi", then\nleaves'], ['2', 'plain']]
    expect(parseCsv(toCsv(rows))).toEqual(rows)
  })

  it('skips empty lines', () => {
    expect(parseCsv('a,b\n\n1,2\n')).toEqual([['a', 'b'], ['1', '2']])
  })
})

describe('sheetCodes', () => {
  const item = (itemCode: string | null) => ({ itemId: 'x', itemCode, category: '', text: '' })

  it('uses the item codes when each item has its own', () => {
    expect(sheetCodes([item('R-1'), item('R-2')], 'B')).toEqual(['R-1', 'R-2'])
  })

  it('numbers the items when a code is missing or repeated', () => {
    expect(sheetCodes([item('R-1'), item(null)], 'B')).toEqual(['B1', 'B2'])
    expect(sheetCodes([item('R-1'), item('r-1')], 'A')).toEqual(['A1', 'A2'])
  })

  it('leaves the marking columns empty', () => {
    const rows = sheetRows([{ itemId: 'i1', itemCode: 'A-1', category: 'Privacy', text: 'Private by default' }], ['A-1'], true)
    expect(rows[1]).toEqual(['i1', 'A-1', 'Privacy', 'Private by default', '', '', '', ''])
  })
})

describe('parseCell', () => {
  it('reads codes, with ~ for partly overlaps', () => {
    expect([...parseCell(' B-1, b-3~ ', codes)!]).toEqual([['b1', 'equivalent'], ['b3', 'partial']])
  })

  it('reads the written-out form too', () => {
    expect([...parseCell('B-1 (same), B-2 (partly), B-3 partly', codes)!]).toEqual([['b1', 'equivalent'], ['b2', 'partial'], ['b3', 'partial']])
  })

  it('tells an unmarked cell from no match', () => {
    expect(parseCell('  ', codes)).toBeNull()
    expect(parseCell('-', codes)!.size).toBe(0)
    expect(parseCell('None', codes)!.size).toBe(0)
  })

  it('refuses an unknown code', () => {
    expect(() => parseCell('B-9', codes)).toThrow('Unknown code "B-9"')
  })
})

describe('answersOf', () => {
  it('takes agreed when filled in, else the shared answer', () => {
    const answers = answersOf(readSheet(sheet([['a1', 'B-1', 'B-2', 'B-2~'], ['a2', 'B-3', 'b-3', '']]), codes))
    expect([...answers.get('a1')!]).toEqual([['b2', 'partial']])
    expect([...answers.get('a2')!]).toEqual([['b3', 'equivalent']])
  })

  it('lists rows that are not finished', () => {
    const rows = readSheet(sheet([['a1', 'B-1', '', ''], ['a2', 'B-1', 'B-2', '']]), codes)
    expect(() => answersOf(rows)).toThrow(/A1: not marked by dennis[\s\S]*A2: markers differ/)
  })

  it('names every bad cell at once', () => {
    expect(() => readSheet(sheet([['a1', 'B-7', '', ''], ['a2', '', 'X', '']]), codes)).toThrow(/A1: Unknown code "B-7"[\s\S]*A2: Unknown code "X"/)
  })
})

describe('agreementOf', () => {
  it('counts shared links and chance-corrected agreement', () => {
    const rows = readSheet(sheet([['a1', 'B-1', 'B-1~', ''], ['a2', 'B-2', '-', '']]), codes)
    const a = agreementOf(rows, 3)
    expect(a).toMatchObject({ rows: 2, pairs: 6, links: { sean: 2, dennis: 1 }, both: 1, sameRelation: 0 })
    expect(a.positive).toBeCloseTo(2 / 3)
    // observed 5/6, chance (1/3)(1/6) + (2/3)(5/6) = 11/18
    expect(a.kappa).toBeCloseTo((5 / 6 - 11 / 18) / (1 - 11 / 18))
  })

  it('leaves out rows only one person has marked', () => {
    const rows = readSheet(sheet([['a1', 'B-1', 'B-1', ''], ['a2', 'B-2', '', '']]), codes)
    expect(agreementOf(rows, 3)).toMatchObject({ rows: 1, both: 1, positive: 1, kappa: 1 })
  })
})

describe('scoreLinks', () => {
  const answers = new Map([
    ['a1', new Map([['b1', 'equivalent' as const]])],
    ['a2', new Map([['b2', 'partial' as const], ['b3', 'equivalent' as const]])],
  ])
  const p = (a: string, b: string, relation: 'equivalent' | 'partial', confidence: number | null): Prediction => ({ itemIdA: a, itemIdB: b, relation, confidence })

  it('gives precision, recall and precision per confidence level', () => {
    const score = scoreLinks([p('a1', 'b1', 'equivalent', 0.9), p('a2', 'b2', 'equivalent', 0.85), p('a1', 'b2', 'partial', 0.6), p('A2', 'B3', 'partial', 0.3)], answers)
    expect(score).toMatchObject({ answerLinks: 3, suggested: 4, correct: 3, precision: 0.75, recall: 1, rightRelation: 1 })
    expect(score.f1).toBeCloseTo(6 / 7)
    expect(score.levels).toEqual([
      { level: 'high', suggested: 2, correct: 2 },
      { level: 'medium', suggested: 1, correct: 0 },
      { level: 'low', suggested: 1, correct: 1 },
    ])
    expect(score.found).toEqual({ equivalent: { total: 2, found: 2 }, partial: { total: 1, found: 1 } })
  })

  it('scores no suggestions as zero, not as an error', () => {
    expect(scoreLinks([], answers)).toMatchObject({ precision: 0, recall: 0, f1: 0 })
  })
})

describe('orientPredictions', () => {
  it('turns pairs round to A then B and drops pairs outside the two guidelines', () => {
    const rows: Prediction[] = [
      { itemIdA: 'B1', itemIdB: 'a1', relation: 'partial', confidence: 0.7 },
      { itemIdA: 'a1', itemIdB: 'c1', relation: 'partial', confidence: 0.7 },
      { itemIdA: 'a1', itemIdB: 'a2', relation: 'partial', confidence: 0.7 },
    ]
    expect(orientPredictions(rows, new Set(['a1', 'a2']), new Set(['b1']))).toEqual([{ itemIdA: 'a1', itemIdB: 'B1', relation: 'partial', confidence: 0.7 }])
  })
})

describe('reportOf', () => {
  it('shows the precision of each confidence level', () => {
    const rows = readSheet(sheet([['a1', 'B-1', 'B-1', '']]), codes)
    const score = scoreLinks([{ itemIdA: 'a1', itemIdB: 'b1', relation: 'equivalent', confidence: 0.9 }], answersOf(rows))
    const report = reportOf({ a: 'ONSA', b: 'Risk' }, agreementOf(rows, 3), score)
    expect(report).toContain('# AI links: ONSA vs Risk')
    expect(report).toContain('| High | 1 | 1 | 100% |')
    expect(report).toContain('| Medium | 0 | 0 | - |')
  })
})
