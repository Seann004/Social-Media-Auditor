import { describe, expect, it } from 'vitest'
import { numberSections, printedNumber } from '../../../../src/features/generator/numbering.js'

/** Checks are grouped under the section heading Claude reports; the code names the categories and numbers the items. */
const checks = (...sections: string[]) => sections.map((section, i) => ({ id: `c${i + 1}`, section }))

const view = (items: { id: string; category: string; itemCode: string }[]) => items.map((i) => [i.id, i.category, i.itemCode])

describe('numberSections', () => {
  it('groups checks by heading in order of first appearance', () => {
    expect(view(numberSections(checks('A', 'B', 'A')))).toEqual([
      ['c1', 'A', '1.1'],
      ['c3', 'A', '1.2'],
      ['c2', 'B', '2.1'],
    ])
  })

  it('merges spellings of one heading and keeps the first spelling', () => {
    const result = numberSections(checks('4. Detrimental use of data', 'Standard 4: Detrimental Use of Data', 'Detrimental use of data'))
    expect(new Set(result.map((i) => i.category))).toEqual(new Set(['4. Detrimental use of data']))
    expect(result.map((i) => i.itemCode)).toEqual(['4.1', '4.2', '4.3'])
  })

  it('reads "&" as "and"', () => {
    const result = numberSections(checks('Parental controls & monitoring', 'Parental controls and monitoring'))
    expect(result.map((i) => i.category)).toEqual(['Parental controls & monitoring', 'Parental controls & monitoring'])
  })

  it('never merges the same words under different numbers', () => {
    const result = numberSections(checks('3. Overview', '4. Overview'))
    expect(view(result)).toEqual([
      ['c1', '3. Overview', '3.1'],
      ['c2', '4. Overview', '4.1'],
    ])
  })

  it('uses the printed numbers when every section has a different one', () => {
    expect(numberSections(checks('2. Data', '5. Toys')).map((i) => i.itemCode)).toEqual(['2.1', '5.1'])
  })

  it('numbers sections in order when one has no printed number', () => {
    expect(numberSections(checks('2. Data', 'Annex C: Lawful basis')).map((i) => i.itemCode)).toEqual(['1.1', '2.1'])
  })

  it('numbers sections in order when two share a printed number', () => {
    expect(numberSections(checks('1. Scope', '1. Best interests')).map((i) => i.itemCode)).toEqual(['1.1', '2.1'])
  })

  it('does not use dotted numbers', () => {
    expect(numberSections(checks('3.1 Opening an account', '3.2 Staying informed')).map((i) => i.itemCode)).toEqual(['1.1', '2.1'])
  })

  it('files a blank heading and a heading named General in one section', () => {
    const result = numberSections([{ section: '' }, { section: 'Age' }, { section: 'General' }])
    expect(result.map((i) => [i.category, i.itemCode])).toEqual([['General', '1.1'], ['General', '1.2'], ['Age', '2.1']])
  })

  it('files a blank heading under General and cuts a long heading to 120 characters', () => {
    const result = numberSections(checks('', '   ', 'H'.repeat(300)))
    expect(result.map((i) => i.category)).toEqual(['General', 'General', 'H'.repeat(120)])
  })

  it('leaves out the raw section and keeps the other fields', () => {
    const [first] = numberSections([{ id: 'x', section: 'A', text: 'Is it so?' }])
    expect(first).toEqual({ id: 'x', text: 'Is it so?', category: 'A', itemCode: '1.1' })
  })

  it('leaves the list given unchanged', () => {
    const input = checks('B', 'A', 'B')
    const copy = structuredClone(input)
    numberSections(input)
    expect(input).toEqual(copy)
  })
})

describe('printedNumber', () => {
  it('reads a number after a label, dropping leading zeros', () => {
    expect(printedNumber('Use case 07: Sign-up')).toBe('7')
    expect(printedNumber('Standard 4: Detrimental use of data')).toBe('4')
    expect(printedNumber('12. Profiling')).toBe('12')
  })

  it('does not read a year, a dotted number or a heading without a number', () => {
    expect(printedNumber('2019 review')).toBeNull()
    expect(printedNumber('3.1 Opening an account')).toBeNull()
    expect(printedNumber('Annex C: Lawful basis')).toBeNull()
  })
})
