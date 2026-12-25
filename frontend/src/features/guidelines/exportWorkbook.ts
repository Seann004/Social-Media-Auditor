/**
 * Turns a laid-out checklist (exportRows) into an ExcelJS workbook styled like the team's
 * EDPB / eSafety checklist files: colours, fonts, borders, widths, a frozen header,
 * Findings dropdowns fed by an OptionLists sheet, Score formulas and the compliance summary.
 * ExcelJS is passed in, so the library is only loaded when someone exports.
 */
import type { Alignment, Borders, Cell, Font, Workbook, Worksheet } from 'exceljs'
import { FIRST_BODY_ROW, SUMMARY_LABELS, type RowKind, type SheetLayout, type SummaryKey } from './exportRows'

export const CHECKLIST_SHEET = 'Audit Checklist'
export const OPTIONS_SHEET = 'OptionLists'

// Score is 9 in the template; 9.01 because ExcelJS drops a width of exactly 9 as its default.
const COLUMN_WIDTHS = [11, 10, 26, 40, 34, 18, 22, 9.01, 20, 32, 60, 10]
const HEADER_HEIGHTS = [31.5, 32.25, 27, 6, 37.5, 27.75]
const LAST_TEMPLATE_COL = 11 // K: the summary and title rows span A–K, as in the template.

// Column positions (1-based, as ExcelJS counts them).
const G = 7
const H = 8
const I = 9
const J = 10
const K = 11

const C = {
  navy: '1F3864', blue: '2E5FA3', brown: '7B5200', grey: 'F2F2F2', greyText: '595959',
  white: 'FFFFFF', black: '000000', findings: 'FFFDE7', score: 'E2EFDA', clause: 'FEF3CD',
  quote: 'FFF9E6', quoteText: '4A3000', group: 'DCE6F2', summary: '1E7145', border: 'BFBFBF',
}

interface CellStyle {
  fill?: string
  font?: Partial<Font>
  align?: Partial<Alignment>
}

const argb = (hex: string) => ({ argb: `FF${hex}` })
const font = (color: string, extra: Partial<Font> = {}): Partial<Font> => ({ name: 'Arial', size: 11, color: argb(color), ...extra })
const CENTER: Partial<Alignment> = { horizontal: 'center', vertical: 'middle', wrapText: true }
const LEFT: Partial<Alignment> = { horizontal: 'left', vertical: 'top', wrapText: true }
const BORDER: Partial<Borders> = Object.fromEntries(
  (['top', 'left', 'bottom', 'right'] as const).map((side) => [side, { style: 'thin', color: argb(C.border) }]),
)

const isTrace = (col: number) => col === J || col === K

/** A SECTION / SUBSECTION / GROUP row: one colour across, brown traceability cells. */
function levelStyle(col: number, fill: string, text: string, traceFill: string, traceText: string): CellStyle {
  if (isTrace(col)) return { fill: traceFill, font: font(traceText, { bold: col === J, italic: col === K }), align: col === K ? LEFT : CENTER }
  return { fill, font: font(text, { bold: true }), align: col <= 2 ? CENTER : LEFT }
}

function itemStyle(col: number): CellStyle {
  if (col <= 2) return { fill: C.white, font: font(C.greyText), align: CENTER }
  if (col === G) return { fill: C.findings, font: font(C.black), align: LEFT }
  if (col === H) return { fill: C.score, font: font(C.navy, { bold: true }), align: CENTER }
  if (col === J) return { fill: C.clause, font: font(C.brown, { bold: true }), align: CENTER }
  if (col === K) return { fill: C.quote, font: font(C.quoteText, { italic: true }), align: LEFT }
  return { fill: C.white, font: font(C.black), align: LEFT }
}

function guideStyle(col: number): CellStyle {
  const fills: Record<number, string> = { [G]: C.findings, [H]: C.score, [J]: C.clause, [K]: C.quote }
  return { fill: fills[col] ?? C.white, font: font(col === G ? C.black : C.navy, { bold: col === H }), align: CENTER }
}

/** The template's look for one cell, or null for a cell left plain. */
function styleFor(kind: RowKind, col: number): CellStyle | null {
  switch (kind) {
    case 'title':
      if (col > LAST_TEMPLATE_COL) return null
      return isTrace(col)
        ? { fill: C.brown, font: font(C.white, { bold: true, size: 10 }), align: CENTER }
        : { fill: C.navy, font: font(C.white, { bold: true }), align: CENTER }
    case 'audit':
      return col > LAST_TEMPLATE_COL ? null : { fill: C.grey, font: font(C.greyText, { bold: true, size: 8 }), align: { ...LEFT, vertical: 'middle' } }
    case 'auditInput':
      if (isTrace(col)) return { fill: C.quote, font: font(C.brown, { italic: true, size: 8 }), align: { ...LEFT, vertical: 'middle' } }
      return col <= I ? { fill: C.findings, font: font(C.black), align: LEFT } : null
    case 'columns':
      return { fill: isTrace(col) ? C.brown : C.blue, font: font(C.white, { bold: true }), align: CENTER }
    case 'guide':
      return guideStyle(col)
    case 'SECTION':
      return levelStyle(col, C.navy, C.white, C.brown, C.white)
    case 'SUBSECTION':
      return levelStyle(col, C.blue, C.white, C.brown, C.white)
    case 'GROUP':
      return levelStyle(col, C.group, C.navy, C.clause, C.brown)
    case 'ITEM':
      return itemStyle(col)
    case 'summaryTitle':
      return col > LAST_TEMPLATE_COL ? null : { fill: C.summary, font: font(C.white, { bold: true, size: 10 }), align: CENTER }
    case 'summary':
      if (col > LAST_TEMPLATE_COL) return null
      return col < H
        ? { fill: C.score, font: font(C.black, { size: 9 }), align: { ...LEFT, vertical: 'middle' } }
        : { fill: C.white, font: font(C.navy, { bold: true, size: 9 }), align: CENTER }
    default:
      return null
  }
}

function applyStyle(cell: Cell, style: CellStyle): void {
  if (style.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: argb(style.fill) }
  if (style.font) cell.font = style.font
  if (style.align) cell.alignment = style.align
  cell.border = BORDER
}

/** Spreadsheet column letters for a 1-based column number (1 → A, 27 → AA). */
function columnLetter(n: number): string {
  let s = ''
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s
  return s
}

/** The template's Score formula: the chosen finding scored by its place in the options list. */
export function scoreFormula(r: number): string {
  const before = `LEFT(F${r},FIND(G${r},F${r})-1)`
  return `IF(OR(G${r}="",F${r}="",F${r}="N/A"),"",IF(G${r}="N/A","N/A",IFERROR(1-(LEN(${before})-LEN(SUBSTITUTE(${before},"|","")))/(LEN(F${r})-LEN(SUBSTITUTE(F${r},"|",""))),"")))`
}

/** The eSafety template's summary formula for one summary line, over the Score cells of the item rows. */
export function summaryFormula(key: SummaryKey, first: number, last: number): string {
  const h = `H${first}:H${last}`
  const auditable = `COUNTIF(${h},"<>Filled")-COUNTIF(${h},"")`
  const score = `SUMIF(${h},"<>"&"Filled",${h})`
  const formulas: Record<SummaryKey, string> = {
    total: auditable,
    compliant: `COUNTIF(${h},1)`,
    partial: `COUNTIF(${h},0.5)`,
    non: `COUNTIF(${h},0)`,
    score,
    max: auditable,
    rate: `IFERROR(${score}/MAX(1,${auditable}),0)`,
  }
  return formulas[key]
}

function writeOptionLists(sheet: Worksheet, options: string[][]): void {
  options.forEach((values, i) => {
    values.forEach((v, c) => { sheet.getCell(i + 1, c + 1).value = v })
  })
}

function addFindingsDropdown(cell: Cell, optionRow: number, optionCount: number): void {
  const last = columnLetter(Math.max(1, optionCount))
  cell.dataValidation = {
    type: 'list',
    allowBlank: true,
    formulae: [`${OPTIONS_SHEET}!$A$${optionRow}:$${last}$${optionRow}`],
    showErrorMessage: true,
    errorStyle: 'stop',
    errorTitle: 'Invalid entry',
    error: 'Please select a value from the dropdown list.',
    showInputMessage: true,
    promptTitle: 'Select finding',
    prompt: 'Choose the applicable answer from the list.',
  }
}

function addMerges(sheet: Worksheet, layout: SheetLayout): void {
  for (const range of ['A1:I1', 'J1:K1', 'A3:B3', 'C3:D3', 'E3:F3', 'G3:I3', 'J3:K3']) sheet.mergeCells(range)
  layout.rows.forEach((row, i) => {
    const r = i + 1
    if (row.kind === 'summaryTitle') sheet.mergeCells(`A${r}:K${r}`)
    if (row.kind === 'summary') {
      sheet.mergeCells(`A${r}:G${r}`)
      sheet.mergeCells(`H${r}:K${r}`)
    }
  })
}

/** Builds the styled two-sheet workbook for a laid-out checklist. */
export function buildWorkbook(excel: { Workbook: new () => Workbook }, layout: SheetLayout): Workbook {
  const book = new excel.Workbook()
  const sheet = book.addWorksheet(CHECKLIST_SHEET, { views: [{ state: 'frozen', ySplit: 6 }] })
  const optionSheet = book.addWorksheet(OPTIONS_SHEET)
  sheet.columns = COLUMN_WIDTHS.map((width) => ({ width }))

  const firstItem = layout.itemRows[0] ?? FIRST_BODY_ROW
  const lastItem = layout.itemRows[layout.itemRows.length - 1] ?? FIRST_BODY_ROW
  const optionRowOf = new Map(layout.itemRows.map((r, i) => [r, i + 1]))
  let summaryIndex = 0

  layout.rows.forEach((row, i) => {
    const r = i + 1
    const sheetRow = sheet.getRow(r)
    if (r <= HEADER_HEIGHTS.length) sheetRow.height = HEADER_HEIGHTS[r - 1]
    row.cells.forEach((value, c) => {
      const cell = sheetRow.getCell(c + 1)
      if (value !== '') cell.value = value
      const style = styleFor(row.kind, c + 1)
      if (style) applyStyle(cell, style)
    })
    if (row.kind === 'ITEM') {
      const optionRow = optionRowOf.get(r) ?? 1
      addFindingsDropdown(sheetRow.getCell(G), optionRow, layout.options[optionRow - 1]?.length ?? 0)
      sheetRow.getCell(H).value = { formula: scoreFormula(r) }
    }
    if (row.kind === 'summary') {
      const key = SUMMARY_LABELS[summaryIndex++].key
      const cell = sheetRow.getCell(H)
      cell.value = { formula: summaryFormula(key, firstItem, lastItem) }
      if (key === 'rate') cell.numFmt = '0%'
    }
  })

  writeOptionLists(optionSheet, layout.options)
  addMerges(sheet, layout)
  return book
}
