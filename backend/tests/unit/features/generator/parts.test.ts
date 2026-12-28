import { describe, expect, it } from 'vitest'
import { locateSections, splitBySize, splitIntoParts } from '../../../../src/features/generator/parts.js'

/** Cutting a guideline's text into parts for step one. Plain data only. */

const joined = (parts: readonly { text: string }[]) => parts.map((p) => p.text).join('')

describe('finding the sections in the text', () => {
  const text = 'Title page\n\nSection A. Alpha begins here.\n\nSection B. Beta begins here.\n\nSection C. Gamma begins here.'

  it('finds three starts at their real positions, in order', () => {
    const found = locateSections(text, [
      { heading: 'A', start: 'Section A. Alpha begins here' },
      { heading: 'B', start: 'Section B. Beta begins here' },
      { heading: 'C', start: 'Section C. Gamma begins here' },
    ])
    expect(found).toEqual([
      { heading: 'A', at: text.indexOf('Section A') },
      { heading: 'B', at: text.indexOf('Section B') },
      { heading: 'C', at: text.indexOf('Section C') },
    ])
  })

  it('finds a start that differs only in spacing, line breaks, quotes and dashes, at its place in the original text', () => {
    const odd = 'Intro\n\n1.\u00a0The \u201cbest\u201d   interests \u2013 of\nthe child come first.'
    const [found] = locateSections(odd, [{ heading: 'One', start: '1. The "best" interests - of the child' }])
    expect(found).toEqual({ heading: 'One', at: odd.indexOf('1.') })
  })

  it('matches each start after the previous section, so a contents page does not reorder sections', () => {
    const withContents = 'Contents\nAlpha rules\nBeta rules\n\nAlpha rules apply here.\n\nBeta rules apply here.'
    const found = locateSections(withContents, [
      { heading: 'Alpha', start: 'Alpha rules apply here' },
      { heading: 'Beta', start: 'Beta rules apply here' },
    ])
    expect(found.map((s) => s.at)).toEqual([withContents.indexOf('Alpha rules apply'), withContents.indexOf('Beta rules apply')])
  })

  it('matches a start that appears twice at its first place after the previous section', () => {
    const twice = 'Gamma part one. Alpha starts now. Gamma part one. Beta.'
    const found = locateSections(twice, [
      { heading: 'Alpha', start: 'Alpha starts now' },
      { heading: 'Gamma', start: 'Gamma part one' },
    ])
    expect(found[1].at).toBe(twice.lastIndexOf('Gamma part one'))
  })

  it('leaves out a start that is not in the text', () => {
    const found = locateSections(text, [
      { heading: 'A', start: 'Section A. Alpha begins here' },
      { heading: 'X', start: 'Nowhere in this document at all' },
      { heading: 'C', start: 'Section C. Gamma begins here' },
    ])
    expect(found.map((s) => s.heading)).toEqual(['A', 'C'])
  })

  it('leaves out a start that only appears before the previous section', () => {
    const found = locateSections(text, [
      { heading: 'B', start: 'Section B. Beta begins here' },
      { heading: 'A', start: 'Section A. Alpha begins here' },
    ])
    expect(found.map((s) => s.heading)).toEqual(['B'])
  })
})

describe('grouping into parts', () => {
  const body = (label: string, size: number) => `${label}\n\n${'word '.repeat(Math.ceil(size / 5))}`.slice(0, size)
  const a = body('Section A', 300)
  const b = body('Section B', 300)
  const c = body('Section C', 500)
  const doc = `Title\n\n${a}\n\n${b}\n\n${c}`
  const sections = [
    { heading: 'A', at: doc.indexOf('Section A') },
    { heading: 'B', at: doc.indexOf('Section B') },
    { heading: 'C', at: doc.indexOf('Section C') },
  ]

  it('loses nothing, keeps every part within the limit, and groups whole sections', () => {
    const parts = splitIntoParts(doc, sections, 700)
    expect(joined(parts)).toBe(doc)
    expect(parts.every((p) => p.text.length <= 700)).toBe(true)
    expect(parts.map((p) => p.section)).toEqual(['', 'A', 'C'])
    expect(parts[1].text.startsWith('Section A')).toBe(true)
    expect(parts[1].text).toContain('Section B')
  })

  it('cuts a section longer than the limit, and every piece keeps its heading', () => {
    const parts = splitIntoParts(doc, sections, 200)
    expect(joined(parts)).toBe(doc)
    expect(parts.every((p) => p.text.length <= 200)).toBe(true)
    const cParts = parts.filter((p) => p.section === 'C')
    expect(cParts.length).toBeGreaterThan(1)
  })

  it('makes the text before the first heading its own part with no section name', () => {
    const parts = splitIntoParts(doc, sections, 10_000)
    expect(parts[0]).toEqual({ text: doc.slice(0, sections[0].at), section: '' })
    expect(joined(parts)).toBe(doc)
  })

  it('cuts by size when no sections were found', () => {
    const parts = splitIntoParts(doc, [], 400)
    expect(joined(parts)).toBe(doc)
    expect(parts.every((p) => p.text.length <= 400 && p.section === '')).toBe(true)
  })
})

describe('cutting by size', () => {
  it('cuts after the last blank line before the limit', () => {
    const text = `${'a'.repeat(30)}\n\n${'b'.repeat(30)}\n\n${'c'.repeat(30)}`
    const parts = splitBySize(text, 70)
    expect(parts[0].text).toBe(`${'a'.repeat(30)}\n\n${'b'.repeat(30)}\n\n`)
    expect(joined(parts)).toBe(text)
  })

  it('falls back to the last line break, then the last space', () => {
    const lines = `${'a'.repeat(30)}\n${'b'.repeat(30)}\n${'c'.repeat(30)}`
    expect(splitBySize(lines, 70)[0].text).toBe(`${'a'.repeat(30)}\n${'b'.repeat(30)}\n`)
    const words = `${'a'.repeat(30)} ${'b'.repeat(30)} ${'c'.repeat(30)}`
    expect(splitBySize(words, 70)[0].text).toBe(`${'a'.repeat(30)} ${'b'.repeat(30)} `)
  })

  it('cuts hard at the limit when there is no break at all', () => {
    const parts = splitBySize('x'.repeat(250), 100)
    expect(parts.map((p) => p.text.length)).toEqual([100, 100, 50])
  })

  it('keeps a short text as one part, with the given section', () => {
    expect(splitBySize('short', 100, 'S')).toEqual([{ text: 'short', section: 'S' }])
  })
})
