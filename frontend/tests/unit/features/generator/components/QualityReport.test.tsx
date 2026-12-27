import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import QualityReport from '../../../../../src/features/generator/components/QualityReport'
import type { QualityReport as QualityReportData, ReviewSummary } from '../../../../../src/features/generator/wholeDocumentApi'

const CLEAN: QualityReportData = {
  quotes: { found: 186, total: 186 },
  severalThings: [],
  repeats: [],
  splitLists: [],
  categories: { total: 17, oneItem: [] },
  severity: { critical: 31, major: 120, minor: 35 },
}

/** Items a1..a20 numbered 11.1..11.20. */
const ITEMS = Array.from({ length: 20 }, (_, i) => ({ id: `a${i + 1}`, itemCode: `11.${i + 1}`, category: '11. Profiling' }))

function show(overrides: Partial<QualityReportData> = {}) {
  render(<QualityReport report={{ ...CLEAN, ...overrides }} items={ITEMS} />)
}

/** The row whose label is the given text. */
const row = (label: string) => screen.getByText(label).closest('li') as HTMLElement

const hasTick = (label: string) => within(row(label)).queryByRole('img', { name: 'No problems' }) !== null
const hasWarning = (label: string) => within(row(label)).queryByRole('img', { name: 'Look at these' }) !== null

describe('QualityReport', () => {
  it('shows its title and says the flags are not verdicts', () => {
    show()
    expect(screen.getByRole('region', { name: 'Quality checks' })).toBeInTheDocument()
    expect(screen.getByText('Flags to look at before saving, not verdicts.')).toBeInTheDocument()
  })

  it('warns when a quote was not found', () => {
    show({ quotes: { found: 185, total: 186 } })
    expect(within(row('Quotes found')).getByText('185 of 186')).toBeInTheDocument()
    expect(hasWarning('Quotes found')).toBe(true)
    expect(hasTick('Quotes found')).toBe(false)
  })

  it('ticks when every quote was found', () => {
    show()
    expect(within(row('Quotes found')).getByText('186 of 186')).toBeInTheDocument()
    expect(hasTick('Quotes found')).toBe(true)
  })

  it('counts the checks that may ask several things and names up to 6 of them', () => {
    show({ severalThings: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'] })
    expect(within(row('May ask several things')).getByText('8 (11.1, 11.2, 11.3, 11.4, 11.5, 11.6, …)')).toBeInTheDocument()
    expect(hasWarning('May ask several things')).toBe(true)
  })

  it('ticks when no check may ask several things', () => {
    show()
    expect(within(row('May ask several things')).getByText('none')).toBeInTheDocument()
    expect(hasTick('May ask several things')).toBe(true)
  })

  it('shows a possible repeat pair by its item numbers', () => {
    show({ repeats: [{ first: 'a5', second: 'a6' }] })
    expect(within(row('Possible repeats')).getByText('1 pair (11.5/11.6)')).toBeInTheDocument()
    expect(hasWarning('Possible repeats')).toBe(true)
  })

  it('says none, with a tick, when there are no possible repeats', () => {
    show()
    expect(within(row('Possible repeats')).getByText('none')).toBeInTheDocument()
    expect(hasTick('Possible repeats')).toBe(true)
  })

  it('counts the lists split into checks and their checks', () => {
    show({ splitLists: [['a1', 'a2', 'a3'], ['a4', 'a5', 'a6', 'a7', 'a8']] })
    expect(within(row('Lists split into checks')).getByText('2 lists (8 checks)')).toBeInTheDocument()
    expect(hasWarning('Lists split into checks')).toBe(true)
  })

  it('says none when no list was split into checks', () => {
    show()
    expect(within(row('Lists split into checks')).getByText('none')).toBeInTheDocument()
    expect(hasTick('Lists split into checks')).toBe(true)
  })

  it('ticks when no category has only one item', () => {
    show()
    expect(within(row('One-item categories')).getByText('0 of 17')).toBeInTheDocument()
    expect(hasTick('One-item categories')).toBe(true)
  })

  it('warns when a category has only one item', () => {
    show({ categories: { total: 17, oneItem: ['5. Data sharing'] } })
    expect(within(row('One-item categories')).getByText('1 of 17')).toBeInTheDocument()
    expect(hasWarning('One-item categories')).toBe(true)
  })

  it('shows the severity spread with neither a tick nor a warning', () => {
    show()
    expect(within(row('Severity')).getByText('critical 31 · major 120 · minor 35')).toBeInTheDocument()
    expect(hasTick('Severity')).toBe(false)
    expect(hasWarning('Severity')).toBe(false)
  })
})

describe('QualityReport: the Review row', () => {
  const reviewed = (over: Partial<Extract<ReviewSummary, { status: 'reviewed' }>> = {}): ReviewSummary => ({
    status: 'reviewed',
    answeredBy: 'claude-sonnet-5-5',
    checked: 150,
    split: 0,
    splitInto: 0,
    severitiesChanged: 0,
    ignored: 0,
    ...over,
  })
  const showReview = (review?: ReviewSummary) => render(<QualityReport report={CLEAN} items={ITEMS} review={review} />)
  const firstRow = () => screen.getAllByRole('listitem')[0]

  it('comes first and says what the review changed', () => {
    showReview(reviewed({ split: 38, splitInto: 91, severitiesChanged: 9 }))
    expect(firstRow()).toHaveTextContent('Review')
    expect(within(row('Review')).getByText('38 checks split into 91 · 9 severities changed')).toBeInTheDocument()
    expect(hasTick('Review')).toBe(true)
  })

  it('uses the singular and counts changes not applied', () => {
    showReview(reviewed({ split: 1, splitInto: 2, severitiesChanged: 1, ignored: 2 }))
    expect(within(row('Review')).getByText('1 check split into 2 · 1 severity changed · 2 changes not applied')).toBeInTheDocument()
  })

  it('says no changes when the review changed nothing', () => {
    showReview(reviewed())
    expect(within(row('Review')).getByText('no changes')).toBeInTheDocument()
  })

  it('warns in amber when the review did not run, and says the first draft is shown', () => {
    showReview({ status: 'not_reviewed', reason: 'credit' })
    const value = within(row('Review')).getByText('Not reviewed: credit used up. The first draft is shown.')
    expect(value.className).toContain('text-amber')
    expect(hasWarning('Review')).toBe(true)
  })

  it.each([
    ['rate', 'Claude was busy'],
    ['declined', 'Claude declined'],
    ['cut_short', 'the reply was cut short'],
    ['unreadable', 'the reply could not be read'],
    ['failed', 'Claude could not be reached'],
  ] as const)('names the reason %s in plain words', (reason, words) => {
    showReview({ status: 'not_reviewed', reason })
    expect(within(row('Review')).getByText(`Not reviewed: ${words}. The first draft is shown.`)).toBeInTheDocument()
  })

  it('has no Review row for a result without a review', () => {
    showReview(undefined)
    expect(screen.queryByText('Review')).toBeNull()
    expect(firstRow()).toHaveTextContent('Quotes found')
  })
})

describe('QualityReport requirements row', () => {
  const coverage = (over: Partial<NonNullable<QualityReportData['requirements']>> = {}) => ({
    found: 142, withCheck: 142, without: [], several: [], ...over,
  })
  const review: ReviewSummary = { status: 'reviewed', answeredBy: 'claude-sonnet-5-5', checked: 142, split: 0, splitInto: 0, severitiesChanged: 0, ignored: 0 }
  const missing = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `R${i + 1}`, statement: `Statement ${i + 1}.` }))

  it('ticks when every requirement has a check', () => {
    show({ requirements: coverage() })
    expect(within(row('Requirements')).getByText('142 found · 142 with a check')).toBeInTheDocument()
    expect(hasTick('Requirements')).toBe(true)
  })

  it('warns in amber and names the requirements without a check', () => {
    show({ requirements: coverage({ withCheck: 139, without: [{ id: 'R17', statement: 'a' }, { id: 'R52', statement: 'b' }, { id: 'R90', statement: 'c' }] }) })
    const value = within(row('Requirements')).getByText('142 found · 3 without a check (R17, R52, R90)')
    expect(value.className).toContain('text-amber')
    expect(hasWarning('Requirements')).toBe(true)
  })

  it('names the first 6 and then "…" when more are missing', () => {
    show({ requirements: coverage({ withCheck: 134, without: missing(8) }) })
    expect(within(row('Requirements')).getByText('142 found · 8 without a check (R1, R2, R3, R4, R5, R6, …)')).toBeInTheDocument()
  })

  it('has no Requirements row for an older result without coverage', () => {
    show()
    expect(screen.queryByText('Requirements')).toBeNull()
  })

  it('comes first, before the Review row', () => {
    render(<QualityReport report={{ ...CLEAN, requirements: coverage() }} items={ITEMS} review={review} />)
    const labels = screen.getAllByRole('listitem').map((li) => li.textContent ?? '')
    expect(labels[0]).toContain('Requirements')
    expect(labels[1]).toContain('Review')
  })
})
