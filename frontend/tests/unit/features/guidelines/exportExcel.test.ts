import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as XLSX from 'xlsx'
import type { ChecklistItem, Guideline } from '../../../../src/types'
import {
  EXPORT_COLUMNS,
  buildExportRows,
  exportFileName,
  exportGuidelineToExcel,
} from '../../../../src/features/guidelines/exportExcel'

vi.mock('xlsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('xlsx')>()
  return { ...actual, writeFile: vi.fn() }
})

const guideline = (over: Partial<Guideline> = {}): Guideline => ({
  id: 'g1',
  name: 'Test Code',
  shortName: 'TEST_CODE',
  version: '1.0 (Excel Import)',
  description: '',
  source: 'Excel Upload',
  categories: [],
  itemCount: 0,
  lastUpdated: '2026-12-26',
  ...over,
})

let n = 0
const item = (over: Partial<ChecklistItem>): ChecklistItem => ({
  id: `i${++n}`,
  guidelineId: 'g1',
  category: 'General',
  text: 'A question?',
  severity: 'major',
  ...over,
})

const COL = Object.fromEntries(EXPORT_COLUMNS.map((c, i) => [c, i])) as Record<string, number>
const dataRows = (rows: string[][]) => rows.slice(2)
const kinds = (rows: string[][]) => dataRows(rows).map((r) => `${r[COL['Row Type']]}:${r[COL['Item ID']]}:${r[COL['Item Name']]}`)

beforeEach(() => { n = 0 })

describe('buildExportRows layout', () => {
  it('starts with the guideline name, then the 13 column titles in order', () => {
    const rows = buildExportRows(guideline(), [item({})])
    expect(rows[0]).toEqual(['Test Code'])
    expect(rows[1]).toEqual([
      'Bil', 'Row Type', 'Item ID', 'Item Name', 'Item Description', 'Help Text', 'Answer Options',
      'Findings', 'Score', 'Notes (optional)', 'Clause Reference', 'Verbatim Clause Text', 'Severity',
    ])
  })

  it('counts Bil across every data row and leaves Findings, Score and Notes empty', () => {
    const rows = buildExportRows(guideline(), [
      item({ category: 'A > Sub' }),
      item({ category: 'A > Sub' }),
    ])
    const data = dataRows(rows)
    expect(data.map((r) => r[COL.Bil])).toEqual(['1', '2', '3', '4'])
    for (const r of data) {
      expect(r[COL.Findings]).toBe('')
      expect(r[COL.Score]).toBe('')
      expect(r[COL['Notes (optional)']]).toBe('')
    }
  })

  it('gives only the name row and the titles for a guideline with no items', () => {
    const rows = buildExportRows(guideline(), [])
    expect(rows).toHaveLength(2)
  })
})

describe('buildExportRows from an imported guideline (trace path on the quote)', () => {
  const imported = [
    item({ category: 'Age > Sign-up', text: 'Are the tools clear?', verbatimClauseText: 'SECTION 1 – Age -> Sign-up -> Usability -> Clear tools\nTools must be clear.' }),
    item({ category: 'Age > Sign-up', text: 'Are tools reachable?', verbatimClauseText: 'SECTION 1 – Age -> Sign-up -> Usability -> Tools reachable\nTools must be reachable.' }),
    item({ category: 'Age > Sign-up', text: 'Is help offered?', verbatimClauseText: 'SECTION 1 – Age -> Sign-up -> Support -> Is help offered?\nHelp is offered.' }),
    item({ category: 'Age > Sign-up', text: 'No path here?', verbatimClauseText: 'Just a quote.\nSecond line.' }),
  ]

  it('uses the full section name from the path, and one GROUP row per group', () => {
    const rows = buildExportRows(guideline(), imported)
    expect(kinds(rows)).toEqual([
      'SECTION:1:SECTION 1 – Age',
      'SUBSECTION:1.1:Sign-up',
      'GROUP::Usability',
      'ITEM::Clear tools',
      'ITEM::Tools reachable',
      'GROUP::Support',
      'ITEM::',
      'ITEM::',
    ])
  })

  it('removes the path line from the quote, and keeps a quote without a path as saved', () => {
    const data = dataRows(buildExportRows(guideline(), imported)).filter((r) => r[COL['Row Type']] === 'ITEM')
    expect(data[0][COL['Verbatim Clause Text']]).toBe('Tools must be clear.')
    expect(data[3][COL['Verbatim Clause Text']]).toBe('Just a quote.\nSecond line.')
  })
})

describe('buildExportRows from a Claude-style guideline (numbered, named)', () => {
  it('takes section and subsection ids from the item numbers and fills every item column', () => {
    const rows = buildExportRows(guideline(), [
      item({
        category: 'Best interests > Development', text: 'Do records show it?', itemCode: '1.2.3', itemName: 'Development',
        helpText: '1. Look', answerOptions: 'Yes/No/Partially', reference: 'Std 1', verbatimClauseText: 'Children develop.', severity: 'critical',
      }),
    ])
    expect(kinds(rows)).toEqual(['SECTION:1:Best interests', 'SUBSECTION:1.2:Development', 'ITEM:1.2.3:Development'])
    const it = dataRows(rows)[2]
    expect(it[COL['Item Description']]).toBe('Do records show it?')
    expect(it[COL['Help Text']]).toBe('1. Look')
    expect(it[COL['Answer Options']]).toBe('Yes/No/Partially')
    expect(it[COL['Clause Reference']]).toBe('Std 1')
    expect(it[COL['Verbatim Clause Text']]).toBe('Children develop.')
    expect(it[COL.Severity]).toBe('critical')
  })
})

describe('buildExportRows numbering and grouping', () => {
  it('numbers sections and subsections in order when items have no numbers', () => {
    const rows = buildExportRows(guideline(), [
      item({ category: 'A > X' }), item({ category: 'A > Y' }), item({ category: 'B > Z' }),
    ])
    expect(kinds(rows).filter((k) => !k.startsWith('ITEM'))).toEqual([
      'SECTION:1:A', 'SUBSECTION:1.1:X', 'SUBSECTION:1.2:Y', 'SECTION:2:B', 'SUBSECTION:2.1:Z',
    ])
    expect(dataRows(rows).filter((r) => r[COL['Row Type']] === 'ITEM').every((r) => r[COL['Item ID']] === '')).toBe(true)
  })

  it('nests a third level, does not repeat a level, and writes a level\'s own items before the levels inside it', () => {
    const rows = buildExportRows(guideline(), [
      item({ category: 'A > Sub > Deep', text: 'deep' }), item({ category: 'A > Sub', text: 'sub' }), item({ category: 'A', text: 'top' }),
    ])
    const order = dataRows(rows).map((r) => r[COL['Row Type']] === 'ITEM' ? r[COL['Item Description']] : `${r[COL['Row Type']]} ${r[COL['Item ID']]} ${r[COL['Item Name']]}`)
    expect(order).toEqual(['SECTION 1 A', 'top', 'SUBSECTION 1.1 Sub', 'sub', 'SUBSECTION 1.1.1 Deep', 'deep'])
  })

  it('keeps a category together when its items are scattered', () => {
    const rows = buildExportRows(guideline(), [
      item({ category: 'A', text: 'a1' }), item({ category: 'B', text: 'b1' }), item({ category: 'A', text: 'a2' }),
    ])
    const order = dataRows(rows).map((r) => r[COL['Row Type']] === 'ITEM' ? r[COL['Item Description']] : `${r[COL['Row Type']]} ${r[COL['Item Name']]}`)
    expect(order).toEqual(['SECTION A', 'a1', 'a2', 'SECTION B', 'b1'])
  })
})

describe('exportFileName', () => {
  it('uses the short name and the version without its source note', () => {
    expect(exportFileName(guideline({ shortName: 'UK_ICO_CHE' }))).toBe('UK_ICO_CHE v1.0.xlsx')
  })
  it('replaces characters Windows refuses', () => {
    expect(exportFileName(guideline({ shortName: 'A/B\\C:D*E?F"G<H>I|J', version: '2.0' }))).toBe('A-B-C-D-E-F-G-H-I-J v2.0.xlsx')
  })
  it('falls back to the full name when there is no short name', () => {
    expect(exportFileName(guideline({ shortName: '', version: '1.0' }))).toBe('Test Code v1.0.xlsx')
  })
})

describe('exportGuidelineToExcel', () => {
  it('writes one file with one sheet named Checklist', () => {
    exportGuidelineToExcel(guideline({ shortName: 'UK_ICO_CHE' }), [item({ category: 'A' })])
    const writeFile = vi.mocked(XLSX.writeFile)
    expect(writeFile).toHaveBeenCalledTimes(1)
    const [wb, name] = writeFile.mock.calls[0]
    expect(name).toBe('UK_ICO_CHE v1.0.xlsx')
    expect(wb.SheetNames).toEqual(['Checklist'])
    const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Checklist, { header: 1 })
    expect(rows[0]).toEqual(['Test Code'])
    expect(rows[1][0]).toBe('Bil')
  })
})
