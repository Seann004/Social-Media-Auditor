import { describe, expect, it } from 'vitest'
import { qualityFlags } from '../../../../src/features/generator/qualityFlags'
import type { QualityReport } from '../../../../src/features/generator/wholeDocumentApi'

const EMPTY: QualityReport = {
  quotes: { found: 0, total: 0 },
  severalThings: [],
  repeats: [],
  splitLists: [],
  categories: { total: 0, oneItem: [] },
  severity: { critical: 0, major: 0, minor: 0 },
}

const report = (overrides: Partial<QualityReport>): QualityReport => ({ ...EMPTY, ...overrides })

/** Items a1..aN in section 4, numbered 4.1..4.N; a section name can be given per item. */
function items(count: number, sections: Record<string, string> = {}) {
  return Array.from({ length: count }, (_, i) => {
    const id = `a${i + 1}`
    return { id, itemCode: `4.${i + 1}`, category: sections[id] ?? '4. Detrimental use of data' }
  })
}

describe('qualityFlags', () => {
  it('flags a single check that may ask several things', () => {
    const flags = qualityFlags(report({ severalThings: ['a2'] }), items(3))
    expect(flags.get('a2')).toEqual(['May ask several things'])
    expect(flags.has('a1')).toBe(false)
  })

  it('names the other check on both checks of a repeat pair', () => {
    const flags = qualityFlags(report({ repeats: [{ first: 'a1', second: 'a6' }] }), items(6))
    expect(flags.get('a1')).toEqual(['May repeat 4.6'])
    expect(flags.get('a6')).toEqual(['May repeat 4.1'])
  })

  it('names every check a check repeats', () => {
    const flags = qualityFlags(report({ repeats: [{ first: 'a1', second: 'a6' }, { first: 'a1', second: 'a7' }] }), items(7))
    expect(flags.get('a1')).toEqual(['May repeat 4.6, 4.7'])
  })

  it('shows the first three repeated checks, then how many more', () => {
    const repeats = ['a2', 'a3', 'a4', 'a5', 'a6'].map((second) => ({ first: 'a1', second }))
    const flags = qualityFlags(report({ repeats }), items(6))
    expect(flags.get('a1')).toEqual(['May repeat 4.2, 4.3, 4.4 +2'])
  })

  it('flags each check from one list split into five', () => {
    const list = ['a1', 'a2', 'a3', 'a4', 'a5']
    const flags = qualityFlags(report({ splitLists: [list] }), items(6))
    for (const id of list) expect(flags.get(id)).toEqual(['One of 5 checks from one list'])
    expect(flags.has('a6')).toBe(false)
  })

  it('flags the only check in its section', () => {
    const flags = qualityFlags(
      report({ categories: { total: 2, oneItem: ['5. Data sharing'] } }),
      items(3, { a3: '5. Data sharing' }),
    )
    expect(flags.get('a3')).toEqual(['Only check in its section'])
    expect(flags.has('a1')).toBe(false)
  })

  it('gives a check flagged by two measures both chips', () => {
    const flags = qualityFlags(report({ severalThings: ['a1'], repeats: [{ first: 'a1', second: 'a2' }] }), items(2))
    expect(flags.get('a1')).toEqual(['May ask several things', 'May repeat 4.2'])
  })

  it('gives no chips for an empty report', () => {
    expect(qualityFlags(EMPTY, items(3)).size).toBe(0)
  })
})
