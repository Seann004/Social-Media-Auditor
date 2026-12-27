import { describe, expect, it } from 'vitest'
import { buildQualityReport, mayAskSeveralThings, type QualityItem } from '../../../../src/features/generator/quality.js'

/** The quality report works out, for free, where a generated checklist needs a look before it is saved. */
let next = 0
const check = (over: Partial<QualityItem> = {}): QualityItem => ({
  id: `i${++next}`,
  text: 'Does the service verify the age of every user?',
  category: 'A',
  severity: 'major',
  checkKind: 'single',
  verbatimClauseText: '',
  quoteFound: true,
  ...over,
})

const report = (items: QualityItem[], doc = '') => buildQualityReport(items, doc)

describe('quotes found', () => {
  it('counts the checks whose quote was found', () => {
    const items = [check(), check({ quoteFound: false }), check()]
    expect(report(items).quotes).toEqual({ found: 2, total: 3 })
  })
})

describe('checks that may ask several things', () => {
  it('flags a single check that joins several things', () => {
    expect(mayAskSeveralThings('Does the service offer A, B, C and D?')).toBe(true)
    const flagged = check({ text: 'Does the service offer A, B, C and D?' })
    expect(report([flagged]).severalThings).toEqual([flagged.id])
  })

  it('does not flag a list check, which may name its parts', () => {
    expect(report([check({ text: 'Does the service offer A, B, C and D?', checkKind: 'list' })]).severalThings).toEqual([])
  })

  it('does not count a leading condition', () => {
    expect(mayAskSeveralThings('If ads are shown, are they off by default for children?')).toBe(false)
  })

  it('does not count an example list', () => {
    expect(mayAskSeveralThings('Does the notice explain uses such as ads, profiling, sharing and research?')).toBe(false)
  })
})

describe('possible repeats', () => {
  it('pairs two questions that differ only by age range', () => {
    const a = check({ text: 'Are help icons shown to children aged 6-9?' })
    const b = check({ text: 'Are help icons shown to children aged 10-12?' })
    expect(report([a, b]).repeats).toEqual([{ first: a.id, second: b.id }])
  })

  it('does not pair questions about different harms', () => {
    const a = check({ text: 'Does the DPIA assess the risk of bullying?' })
    const b = check({ text: 'Does the DPIA assess the risk of grooming?' })
    expect(report([a, b]).repeats).toEqual([])
  })

  it('does not pair questions too short to judge', () => {
    expect(report([check({ text: 'Ads off?' }), check({ text: 'Ads off?' })]).repeats).toEqual([])
  })
})

describe('lists split into checks', () => {
  const LEAD = 'You should consider:'
  const BULLETS = ['risk of bullying;', 'risk of grooming;', 'risk of self-harm content.']
  const onLines = [LEAD, ...BULLETS.map((b) => `\u2022 ${b}`)].join('\n')
  const onOneLine = [LEAD, ...BULLETS.map((b) => `\u2022 ${b}`)].join(' ')
  const perBullet = () => BULLETS.map((b) => check({ verbatimClauseText: b }))

  it('reports three checks that each quote one bullet of one list', () => {
    const items = perBullet()
    expect(report(items, onLines).splitLists).toEqual([items.map((i) => i.id)])
  })

  it('does not report a list split into two checks', () => {
    expect(report(perBullet().slice(0, 2), onLines).splitLists).toEqual([])
  })

  it('finds the list when the bullets are written on one line', () => {
    const items = perBullet()
    expect(report(items, onOneLine).splitLists).toEqual([items.map((i) => i.id)])
  })

  it('does not count a check that quotes the lead-in and all the bullets', () => {
    const whole = check({ verbatimClauseText: onOneLine })
    const items = [whole, ...perBullet().slice(0, 2)]
    expect(report(items, onOneLine).splitLists).toEqual([])
  })

  it('finds the bullets when their text also appears earlier, outside the list', () => {
    const items = perBullet()
    const doc = `Contents: ${BULLETS.join(' ')}\n\n${onLines}`
    expect(report(items, doc).splitLists).toEqual([items.map((i) => i.id)])
  })

  it('places a quote cut with "..." by the part before the cut', () => {
    const items = [...perBullet().slice(0, 2), check({ verbatimClauseText: 'risk of self-harm ... content.' })]
    expect(report(items, onLines).splitLists).toEqual([items.map((i) => i.id)])
  })
})

describe('categories', () => {
  it('counts the categories and names those with one item', () => {
    const items = [check({ category: 'A' }), check({ category: 'A' }), check({ category: 'B' })]
    expect(report(items).categories).toEqual({ total: 2, oneItem: ['B'] })
  })
})

describe('severity spread', () => {
  it('counts each severity', () => {
    const items = [check({ severity: 'critical' }), check({ severity: 'major' }), check({ severity: 'major' })]
    expect(report(items).severity).toEqual({ critical: 1, major: 2, minor: 0 })
  })
})

describe('requirements coverage in the report', () => {
  it('has no requirements part without coverage, and carries it when given', () => {
    expect(buildQualityReport([], '')).not.toHaveProperty('requirements')
    const coverage = { found: 1, withCheck: 1, without: [], several: [] }
    expect(buildQualityReport([], '', coverage).requirements).toEqual(coverage)
  })
})
