import { describe, it, expect, beforeAll } from 'vitest'
import ExcelJS from 'exceljs'
import type { ChecklistItem, Guideline } from '../../../../src/types'
import { buildSheetLayout } from '../../../../src/features/guidelines/exportRows'
import {
  CHECKLIST_SHEET,
  OPTIONS_SHEET,
  buildWorkbook,
  scoreFormula,
  summaryFormula,
} from '../../../../src/features/guidelines/exportWorkbook'

const guideline: Guideline = {
  id: 'g1', name: 'Test Code', shortName: 'TEST_CODE', version: '1.0', description: '',
  source: 'Excel Upload', categories: [], itemCount: 0, lastUpdated: '2026-12-26',
}

const item = (over: Partial<ChecklistItem>): ChecklistItem => ({
  id: Math.random().toString(36), guidelineId: 'g1', category: 'A > Sub', text: 'Q?', severity: 'major', ...over,
})

// Rows: 7 SECTION, 8 SUBSECTION, 9 GROUP, 10 ITEM, 11 ITEM, 12 blank, 13 summary title, 14-20 summary.
const ITEMS = [
  item({ text: 'Q1?', answerOptions: '0 times | 1 time | 2 times', severity: 'critical', verbatimClauseText: 'S1 -> Sub -> Grp -> Name one\nQuote one.' }),
  item({ text: 'Q2?', verbatimClauseText: 'S1 -> Sub -> Grp -> Name two\nQuote two.' }),
]

async function roundTrip(items: ChecklistItem[]): Promise<ExcelJS.Workbook> {
  const wb = buildWorkbook(ExcelJS, buildSheetLayout(guideline, items))
  const buffer = await wb.xlsx.writeBuffer()
  const back = new ExcelJS.Workbook()
  await back.xlsx.load(buffer as ArrayBuffer)
  return back
}

const fill = (c: ExcelJS.Cell) => (c.fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb
let wb: ExcelJS.Workbook
let ws: ExcelJS.Worksheet

beforeAll(async () => {
  wb = await roundTrip(ITEMS)
  ws = wb.getWorksheet(CHECKLIST_SHEET)!
})

describe('workbook sheets', () => {
  it('has exactly the checklist sheet and the OptionLists sheet', () => {
    expect(wb.worksheets.map((s) => s.name)).toEqual(['Audit Checklist', 'OptionLists'])
    expect(OPTIONS_SHEET).toBe('OptionLists')
  })
})

describe('styling copied from the template', () => {
  it('styles the title navy with white bold Arial, and TRACEABILITY MAPPING brown', () => {
    expect(fill(ws.getCell('A1'))).toBe('FF1F3864')
    expect(ws.getCell('A1').font).toMatchObject({ name: 'Arial', bold: true, color: { argb: 'FFFFFFFF' } })
    expect(fill(ws.getCell('J1'))).toBe('FF7B5200')
  })

  it('shades the audit-details row light grey', () => {
    expect(fill(ws.getCell('A2'))).toBe('FFF2F2F2')
    expect(ws.getCell('A2').font).toMatchObject({ bold: true, color: { argb: 'FF595959' } })
  })

  it('colours the column titles blue, with the two traceability columns brown', () => {
    expect(fill(ws.getCell('A5'))).toBe('FF2E5FA3')
    expect(fill(ws.getCell('H5'))).toBe('FF2E5FA3')
    expect(fill(ws.getCell('J5'))).toBe('FF7B5200')
    expect(fill(ws.getCell('K5'))).toBe('FF7B5200')
    expect(ws.getCell('A5').font).toMatchObject({ bold: true, color: { argb: 'FFFFFFFF' } })
  })

  it('colours a section row navy with brown traceability cells, and a subsection row blue', () => {
    expect(fill(ws.getCell('A7'))).toBe('FF1F3864')
    expect(fill(ws.getCell('K7'))).toBe('FF7B5200')
    expect(fill(ws.getCell('A8'))).toBe('FF2E5FA3')
  })

  it('colours a group row light blue with navy bold text', () => {
    expect(fill(ws.getCell('A9'))).toBe('FFDCE6F2')
    expect(ws.getCell('C9').font).toMatchObject({ bold: true, color: { argb: 'FF1F3864' } })
  })

  it('shades the item cells: Findings yellow, Score green, Clause gold, quote cream in italic', () => {
    expect(fill(ws.getCell('G10'))).toBe('FFFFFDE7')
    expect(fill(ws.getCell('H10'))).toBe('FFE2EFDA')
    expect(fill(ws.getCell('J10'))).toBe('FFFEF3CD')
    expect(fill(ws.getCell('K10'))).toBe('FFFFF9E6')
    expect(ws.getCell('K10').font).toMatchObject({ italic: true })
  })

  it('puts thin grey borders on body cells', () => {
    expect(ws.getCell('D10').border?.top).toMatchObject({ style: 'thin', color: { argb: 'FFBFBFBF' } })
  })
})

describe('merges, sizes and freeze', () => {
  it('merges the title, TRACEABILITY MAPPING, the row-3 boxes and each summary row', () => {
    const merges = (ws.model as unknown as { merges: string[] }).merges
    for (const m of ['A1:I1', 'J1:K1', 'A3:B3', 'C3:D3', 'E3:F3', 'G3:I3', 'J3:K3', 'A13:K13', 'A14:G14', 'H14:K14', 'A20:G20', 'H20:K20']) {
      expect(merges).toContain(m)
    }
  })

  it('sets the 12 column widths and the six header row heights', () => {
    expect(ws.columns.map((c) => Math.round(c.width ?? 0))).toEqual([11, 10, 26, 40, 34, 18, 22, 9, 20, 32, 60, 10])
    expect([1, 2, 3, 4, 5, 6].map((r) => ws.getRow(r).height)).toEqual([31.5, 32.25, 27, 6, 37.5, 27.75])
  })

  it('freezes the sheet below row 6', () => {
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 6 })
  })
})

describe('dropdowns and formulas', () => {
  it("gives each item's Findings a list limited to its own OptionLists row, with the template's messages", () => {
    const v10 = ws.getCell('G10').dataValidation
    expect(v10).toMatchObject({
      type: 'list', allowBlank: true, showErrorMessage: true, errorStyle: 'stop',
      errorTitle: 'Invalid entry', error: 'Please select a value from the dropdown list.',
      promptTitle: 'Select finding', prompt: 'Choose the applicable answer from the list.',
    })
    expect(v10.formulae).toEqual(['OptionLists!$A$1:$C$1'])
    expect(ws.getCell('G11').dataValidation.formulae).toEqual(['OptionLists!$A$2:$C$2'])
  })

  it('gives an item with N/A a four-entry dropdown while its written options keep three', async () => {
    const wb = await roundTrip([item({ text: 'If ads are shown, are they off?', answerOptions: 'Yes | Partially | No | N/A' })])
    const sheet = wb.getWorksheet('Audit Checklist')!
    const row = [...Array(sheet.rowCount).keys()].map((i) => i + 1).find((r) => sheet.getCell(`A${r}`).value === 'ITEM')!
    expect(sheet.getCell(`G${row}`).dataValidation.formulae).toEqual(['OptionLists!$A$1:$D$1'])
    expect(sheet.getCell(`F${row}`).value).toBe('Yes | Partially | No')
    expect(['A1', 'B1', 'C1', 'D1'].map((c) => wb.getWorksheet('OptionLists')!.getCell(c).value)).toEqual(['Yes', 'Partially', 'No', 'N/A'])
  })

  it('puts no dropdown on section, subsection, group or summary rows', () => {
    for (const r of [7, 8, 9, 14]) expect(ws.getCell(`G${r}`).dataValidation).toBeFalsy()
  })

  it("gives each item's Score the template formula for its own row, and other rows none", () => {
    expect((ws.getCell('H10').value as ExcelJS.CellFormulaValue).formula).toBe(scoreFormula(10))
    expect((ws.getCell('H11').value as ExcelJS.CellFormulaValue).formula).toBe(scoreFormula(11))
    expect(scoreFormula(10)).toBe(
      'IF(OR(G10="",F10="",F10="N/A"),"",IF(G10="N/A","N/A",IFERROR(1-(LEN(LEFT(F10,FIND(G10,F10)-1))-LEN(SUBSTITUTE(LEFT(F10,FIND(G10,F10)-1),"|","")))/(LEN(F10)-LEN(SUBSTITUTE(F10,"|",""))),"")))',
    )
    for (const r of [7, 8, 9]) expect(ws.getCell(`H${r}`).value).toBeFalsy()
  })

  it("lists each item's options on its own OptionLists row", () => {
    const opts = wb.getWorksheet(OPTIONS_SHEET)!
    expect([1, 2, 3].map((c) => opts.getCell(1, c).value)).toEqual(['0 times', '1 time', '2 times'])
    expect([1, 2, 3].map((c) => opts.getCell(2, c).value)).toEqual(['Yes', 'Partially', 'No'])
  })

  it('uses the eSafety summary formulas over exactly the item rows, and shows the rate as a percentage', () => {
    const f = (r: number) => (ws.getCell(`H${r}`).value as ExcelJS.CellFormulaValue).formula
    expect(f(14)).toBe('COUNTIF(H10:H11,"<>Filled")-COUNTIF(H10:H11,"")')
    expect(f(15)).toBe('COUNTIF(H10:H11,1)')
    expect(f(16)).toBe('COUNTIF(H10:H11,0.5)')
    expect(f(17)).toBe('COUNTIF(H10:H11,0)')
    expect(f(18)).toBe('SUMIF(H10:H11,"<>"&"Filled",H10:H11)')
    expect(f(19)).toBe('COUNTIF(H10:H11,"<>Filled")-COUNTIF(H10:H11,"")')
    expect(f(20)).toBe('IFERROR(SUMIF(H10:H11,"<>"&"Filled",H10:H11)/MAX(1,COUNTIF(H10:H11,"<>Filled")-COUNTIF(H10:H11,"")),0)')
    expect(ws.getCell('H20').numFmt).toBe('0%')
    expect(summaryFormula('compliant', 10, 11)).toBe('COUNTIF(H10:H11,1)')
  })

  it('still writes valid summary formulas for a guideline with no items', async () => {
    const empty = (await roundTrip([])).getWorksheet(CHECKLIST_SHEET)!
    // Rows: 7 blank, 8 title, 9-15 summary; the range is the single empty row 7.
    expect((empty.getCell('H9').value as ExcelJS.CellFormulaValue).formula).toBe('COUNTIF(H7:H7,"<>Filled")-COUNTIF(H7:H7,"")')
  })
})

describe('severity', () => {
  it('puts each item severity in the last column, blank on section rows', () => {
    expect(ws.getCell('L10').value).toBe('critical')
    expect(ws.getCell('L11').value).toBe('major')
    expect(ws.getCell('L7').value).toBeFalsy()
  })
})
