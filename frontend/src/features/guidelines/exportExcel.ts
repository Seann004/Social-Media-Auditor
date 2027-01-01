/**
 * Export a guideline as an .xlsx file in the team's checklist template (see exportRows and
 * exportWorkbook), so it can be audited in Excel or imported again (Generator → Excel Checklist).
 * ExcelJS is large, so it is loaded only when someone exports.
 */
import type { ChecklistItem, Guideline } from '../../types'
import { buildSheetLayout } from './exportRows'

const FORBIDDEN_IN_FILE_NAMES = /[\\/:*?"<>|]/g
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** Long enough for any real title, and well inside what Windows allows for a whole path. */
const MAX_TITLE = 120

/** "<title> v<version>.xlsx", with characters Windows refuses in file names replaced. */
export function exportFileName(guideline: Guideline): string {
  const title = (guideline.name.trim() || guideline.shortName.trim()).slice(0, MAX_TITLE).trim()
  const version = guideline.version.split(' (')[0].trim()
  return `${title} v${version}.xlsx`.replace(FORBIDDEN_IN_FILE_NAMES, '-')
}

function download(data: ArrayBuffer, fileName: string): void {
  const url = URL.createObjectURL(new Blob([data], { type: XLSX_MIME }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Released a moment later: revoking during the click can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Builds the styled workbook and has the browser download it. Rejects if the file can't be built. */
export async function exportGuidelineToExcel(guideline: Guideline, items: ChecklistItem[]): Promise<void> {
  const [{ default: ExcelJS }, { buildWorkbook }] = await Promise.all([import('exceljs'), import('./exportWorkbook')])
  const book = buildWorkbook(ExcelJS, buildSheetLayout(guideline, items))
  const data = await book.xlsx.writeBuffer()
  download(data as ArrayBuffer, exportFileName(guideline))
}
