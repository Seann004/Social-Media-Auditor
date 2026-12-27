import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import QualityReport from '../../../../../src/features/generator/components/QualityReport'
import type { QualityReport as QualityReportData } from '../../../../../src/features/generator/wholeDocumentApi'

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
