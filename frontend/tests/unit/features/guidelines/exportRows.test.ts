import { describe, it, expect, beforeEach } from 'vitest'
import type { ChecklistItem, Guideline } from '../../../../src/types'
import {
  EXPORT_COLUMNS,
  FIRST_BODY_ROW,
  SUMMARY_LABELS,
  buildSheetLayout,
  splitOptions,
  type SheetLayout,
} from '../../../../src/features/guidelines/exportRows'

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
const VERBATIM = COL['Verbatim Clause Text']
/** Body rows: from row 7 up to (not including) the blank row before the summary. */
const body = (l: SheetLayout) => l.rows.slice(FIRST_BODY_ROW - 1, l.rows.findIndex((r) => r.kind === 'blank'))
const kinds = (l: SheetLayout) => body(l).map((r) => `${r.cells[COL['Row Type']]}:${r.cells[COL['Item ID']]}:${r.cells[COL['Item Name']]}`)

beforeEach(() => { n = 0 })

describe('buildSheetLayout header rows', () => {
  const l = buildSheetLayout(guideline(), [item({})])

  it('puts the title and TRACEABILITY MAPPING on row 1', () => {
    expect(l.rows[0].kind).toBe('title')
    expect(l.rows[0].cells[0]).toBe('TEST CODE  |  AUDIT CHECKLIST')
    expect(l.rows[0].cells[COL['Clause Reference']]).toBe('TRACEABILITY MAPPING')
  })

  it('puts the four audit-detail labels in A, C, E and G of row 2', () => {
    expect(l.rows[1].kind).toBe('audit')
    expect([l.rows[1].cells[0], l.rows[1].cells[2], l.rows[1].cells[4], l.rows[1].cells[6]]).toEqual([
      'Platform / Service Audited:', 'Auditor Name:', 'Audit Date (DD/MM/YYYY):', 'Audit Reference No.:',
    ])
  })

  it('leaves the input boxes empty on row 3 and names the source there', () => {
    expect(l.rows[2].kind).toBe('auditInput')
    expect(l.rows[2].cells.slice(0, 9).every((c) => c === '')).toBe(true)
    expect(l.rows[2].cells[COL['Clause Reference']]).toBe('Source: Test Code')
  })

  it('adds the website address to the source line for a website guideline', () => {
    const w = buildSheetLayout(guideline({ name: 'EDPD', source: 'https://www.edpb.europa.eu/guidelines' }), [])
    expect(w.rows[2].cells[COL['Clause Reference']]).toBe('Source: EDPD | https://www.edpb.europa.eu/guidelines')
  })

  it('leaves row 4 empty', () => {
    expect(l.rows[3].kind).toBe('spacer')
    expect(l.rows[3].cells.every((c) => c === '')).toBe(true)
  })

  it('puts the 12 column titles on row 5, without Bil, with Severity last', () => {
    expect(l.rows[4].kind).toBe('columns')
    expect(l.rows[4].cells).toEqual([
      'Row Type', 'Item ID', 'Item Name', 'Item Description', 'Help Text', 'Answer Options',
      'Findings', 'Score', 'Notes', 'Clause\nReference', 'Verbatim Clause Text\n(Test Code)', 'Severity',
    ])
  })

  it('puts the column guide on row 6', () => {
    expect(l.rows[5].kind).toBe('guide')
    expect(l.rows[5].cells).toEqual([
      '', 'Unique ID.', 'Short label.', 'Audit question.', 'Guidance for auditor.', 'Answer of question',
      'AUDITOR FILLS THIS', '', 'Optional evidence\n/ observations', 'Exact clause ref.\nfrom source',
      'Word-for-word text of that clause. Verify mapping accuracy.', 'critical / major / minor',
    ])
  })

  it('starts the body on row 7 and gives every row 12 cells', () => {
    expect(FIRST_BODY_ROW).toBe(7)
    expect(l.rows[6].kind).toBe('SECTION')
    expect(l.rows.every((r) => r.cells.length === 12)).toBe(true)
  })
})

describe('buildSheetLayout from an imported guideline (trace path on the quote)', () => {
  const imported = [
    item({ category: 'Age > Sign-up', text: 'Are the tools clear?', verbatimClauseText: 'SECTION 1 – Age -> Sign-up -> Usability -> Clear tools\nTools must be clear.' }),
    item({ category: 'Age > Sign-up', text: 'Are tools reachable?', verbatimClauseText: 'SECTION 1 – Age -> Sign-up -> Usability -> Tools reachable\nTools must be reachable.' }),
    item({ category: 'Age > Sign-up', text: 'Is help offered?', verbatimClauseText: 'SECTION 1 – Age -> Sign-up -> Support -> Is help offered?\nHelp is offered.' }),
    item({ category: 'Age > Sign-up', text: 'No path here?', verbatimClauseText: 'Just a quote.\nSecond line.' }),
  ]

  it('uses the full section name from the path, and one GROUP row per group', () => {
    expect(kinds(buildSheetLayout(guideline(), imported))).toEqual([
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
    const items = body(buildSheetLayout(guideline(), imported)).filter((r) => r.kind === 'ITEM')
    expect(items[0].cells[VERBATIM]).toBe('Tools must be clear.')
    expect(items[3].cells[VERBATIM]).toBe('Just a quote.\nSecond line.')
  })
})

describe('buildSheetLayout from a Claude-style guideline (numbered, named)', () => {
  it('takes section and subsection ids from the item numbers and fills every item column', () => {
    const l = buildSheetLayout(guideline(), [
      item({
        category: 'Best interests > Development', text: 'Do records show it?', itemCode: '1.2.3', itemName: 'Development',
        helpText: '1. Look', answerOptions: 'Yes | No | Partially', reference: 'Std 1', verbatimClauseText: 'Children develop.', severity: 'critical',
      }),
    ])
    expect(kinds(l)).toEqual(['SECTION:1:Best interests', 'SUBSECTION:1.2:Development', 'ITEM:1.2.3:Development'])
    const row = body(l)[2].cells
    expect(row[COL['Item Description']]).toBe('Do records show it?')
    expect(row[COL['Help Text']]).toBe('1. Look')
    expect(row[COL['Answer Options']]).toBe('Yes | No | Partially')
    expect(row[COL.Findings]).toBe('')
    expect(row[COL.Score]).toBe('')
    expect(row[COL['Clause Reference']]).toBe('Std 1')
    expect(row[VERBATIM]).toBe('Children develop.')
    expect(row[COL.Severity]).toBe('critical')
  })

  it('repeats a section or subsection number in Clause Reference and its name in the quote column', () => {
    const l = buildSheetLayout(guideline(), [item({ category: 'A > B', itemCode: '3.1.1' })])
    const [section, sub] = body(l)
    expect([section.cells[COL['Clause Reference']], section.cells[VERBATIM]]).toEqual(['3', 'A'])
    expect([sub.cells[COL['Clause Reference']], sub.cells[VERBATIM]]).toEqual(['3.1', 'B'])
    expect(section.cells[COL.Severity]).toBe('')
  })
})

describe('buildSheetLayout numbering and grouping', () => {
  it('numbers sections and subsections in order when items have no numbers', () => {
    const l = buildSheetLayout(guideline(), [item({ category: 'A > X' }), item({ category: 'A > Y' }), item({ category: 'B > Z' })])
    expect(kinds(l).filter((k) => !k.startsWith('ITEM'))).toEqual([
      'SECTION:1:A', 'SUBSECTION:1.1:X', 'SUBSECTION:1.2:Y', 'SECTION:2:B', 'SUBSECTION:2.1:Z',
    ])
    expect(body(l).filter((r) => r.kind === 'ITEM').every((r) => r.cells[COL['Item ID']] === '')).toBe(true)
  })

  it("nests a third level, does not repeat a level, and writes a level's own items before the levels inside it", () => {
    const l = buildSheetLayout(guideline(), [
      item({ category: 'A > Sub > Deep', text: 'deep' }), item({ category: 'A > Sub', text: 'sub' }), item({ category: 'A', text: 'top' }),
    ])
    const order = body(l).map((r) => (r.kind === 'ITEM' ? r.cells[COL['Item Description']] : `${r.kind} ${r.cells[1]} ${r.cells[2]}`))
    expect(order).toEqual(['SECTION 1 A', 'top', 'SUBSECTION 1.1 Sub', 'sub', 'SUBSECTION 1.1.1 Deep', 'deep'])
  })

  it('keeps a category together when its items are scattered', () => {
    const l = buildSheetLayout(guideline(), [item({ category: 'A', text: 'a1' }), item({ category: 'B', text: 'b1' }), item({ category: 'A', text: 'a2' })])
    const order = body(l).map((r) => (r.kind === 'ITEM' ? r.cells[COL['Item Description']] : `${r.kind} ${r.cells[2]}`))
    expect(order).toEqual(['SECTION A', 'a1', 'a2', 'SECTION B', 'b1'])
  })
})

describe('answer options', () => {
  it('keeps saved options and gives an item without any "Yes | Partially | No", best answer first', () => {
    const l = buildSheetLayout(guideline(), [item({ answerOptions: '0 times | 1 time' }), item({})])
    expect(body(l).filter((r) => r.kind === 'ITEM').map((r) => r.cells[COL['Answer Options']])).toEqual(['0 times | 1 time', 'Yes | Partially | No'])
    expect(l.options).toEqual([['0 times', '1 time'], ['Yes', 'Partially', 'No']])
  })

  it('splits on "|", trims spaces, keeps N/A and drops empty parts', () => {
    expect(splitOptions('  Yes |No|  N/A | ')).toEqual(['Yes', 'No', 'N/A'])
  })

  it('splits options written with "/" (as in the ONSA file) when there is no "|", keeping N/A whole', () => {
    expect(splitOptions('Yes/No/Partially')).toEqual(['Yes', 'No', 'Partially'])
    expect(splitOptions('Yes - Prohibited / Yes - Restricted / No / Partially')).toEqual(['Yes - Prohibited', 'Yes - Restricted', 'No', 'Partially'])
    expect(splitOptions('Yes/No/N/A')).toEqual(['Yes', 'No', 'N/A'])
  })

  it('writes "/" options in the "|" form the Score formula counts, with N/A only in the dropdown', () => {
    const l = buildSheetLayout(guideline(), [item({ answerOptions: 'Yes/No/N/A' })])
    expect(body(l).find((r) => r.kind === 'ITEM')!.cells[COL['Answer Options']]).toBe('Yes | No')
    expect(l.options).toEqual([['Yes', 'No', 'N/A']])
  })

  it('keeps N/A out of the written options, so it never takes a score place, but offers it in the dropdown', () => {
    const l = buildSheetLayout(guideline(), [item({ answerOptions: 'Yes | Partially | No | N/A' })])
    expect(body(l).find((r) => r.kind === 'ITEM')!.cells[COL['Answer Options']]).toBe('Yes | Partially | No')
    expect(l.options).toEqual([['Yes', 'Partially', 'No', 'N/A']])
  })

  it('writes "N/A" as it is when it is the only option', () => {
    const l = buildSheetLayout(guideline(), [item({ answerOptions: 'N/A' })])
    expect(body(l).find((r) => r.kind === 'ITEM')!.cells[COL['Answer Options']]).toBe('N/A')
    expect(l.options).toEqual([['N/A']])
  })
})

describe('evidence note', () => {
  it('says in Notes where the evidence is, and leaves Notes empty without a source', () => {
    const l = buildSheetLayout(guideline(), [item({ evidenceSource: 'documents' }), item({ evidenceSource: 'product' }), item({})])
    expect(body(l).filter((r) => r.kind === 'ITEM').map((r) => r.cells[COL['Notes']])).toEqual([
      'Evidence: needs company documents',
      'Evidence: on the product',
      '',
    ])
  })
})

describe('row bookkeeping', () => {
  it('reports the 1-based row of every item, in the same order as the options', () => {
    const l = buildSheetLayout(guideline(), [item({ category: 'A', answerOptions: 'X | Y' }), item({ category: 'A > S' })])
    expect(l.itemRows).toEqual([8, 10])
    expect(l.itemRows.map((r) => l.rows[r - 1].kind)).toEqual(['ITEM', 'ITEM'])
    expect(l.options[0]).toEqual(['X', 'Y'])
  })

  it('gives every row a kind', () => {
    const l = buildSheetLayout(guideline(), [item({ category: 'A > S', verbatimClauseText: 'S1 -> S -> G -> Name\nq' })])
    expect(l.rows.map((r) => r.kind)).toEqual([
      'title', 'audit', 'auditInput', 'spacer', 'columns', 'guide',
      'SECTION', 'SUBSECTION', 'GROUP', 'ITEM',
      'blank', 'summaryTitle', 'summary', 'summary', 'summary', 'summary', 'summary', 'summary', 'summary',
    ])
  })
})

describe('compliance summary', () => {
  it('follows the items after one blank row, with the eSafety labels in order', () => {
    const l = buildSheetLayout(guideline(), [item({})])
    const start = l.rows.findIndex((r) => r.kind === 'summaryTitle')
    expect(l.rows[start - 1].kind).toBe('blank')
    expect(l.rows[start].cells[0]).toBe('COMPLIANCE SUMMARY')
    expect(l.rows.slice(start + 1).map((r) => r.cells[0])).toEqual([...SUMMARY_LABELS.map((s) => s.label)])
    expect(SUMMARY_LABELS.map((s) => s.label)).toEqual([
      'Total Auditable Items', 'Compliant  (Yes = 1 point)', 'Partially Compliant  (Partially = 0.5)',
      'Non-Compliant  (No = 0 points)', 'Total Score Achieved', 'Maximum Possible Score', 'Compliance Rate',
    ])
  })

  it('gives only the header rows and the summary for a guideline with no items', () => {
    const l = buildSheetLayout(guideline(), [])
    expect(l.itemRows).toEqual([])
    expect(l.options).toEqual([])
    expect(l.rows.map((r) => r.kind)).toEqual([
      'title', 'audit', 'auditInput', 'spacer', 'columns', 'guide',
      'blank', 'summaryTitle', 'summary', 'summary', 'summary', 'summary', 'summary', 'summary', 'summary',
    ])
  })
})
