import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import ExcelJS from 'exceljs'
import type { ChecklistItem, Guideline } from '../../../../src/types'
import { exportFileName, exportGuidelineToExcel } from '../../../../src/features/guidelines/exportExcel'
import * as workbook from '../../../../src/features/guidelines/exportWorkbook'

const guideline = (over: Partial<Guideline> = {}): Guideline => ({
  id: 'g1', name: 'Test Code', shortName: 'TEST_CODE', version: '1.0 (Excel Import)', description: '',
  source: 'Excel Upload', categories: [], itemCount: 0, lastUpdated: '2026-12-26', ...over,
})
const item = (over: Partial<ChecklistItem>): ChecklistItem => ({
  id: 'i1', guidelineId: 'g1', category: 'A', text: 'Q?', severity: 'major', ...over,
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
  let saved: { name: string; blob: Blob }[]
  let lastBlob: Blob | null

  beforeEach(() => {
    saved = []
    lastBlob = null
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn((b: Blob) => { lastBlob = b; return 'blob:x' }), revokeObjectURL: vi.fn() })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, blob: lastBlob! })
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('saves one styled workbook under the guideline file name', async () => {
    await exportGuidelineToExcel(guideline({ shortName: 'UK_ICO_CHE' }), [item({})])
    expect(saved).toHaveLength(1)
    expect(saved[0].name).toBe('UK_ICO_CHE v1.0.xlsx')
    const back = new ExcelJS.Workbook()
    await back.xlsx.load(await saved[0].blob.arrayBuffer())
    expect(back.worksheets.map((s) => s.name)).toEqual(['Audit Checklist', 'OptionLists'])
    expect(back.getWorksheet('Audit Checklist')!.getCell('A1').value).toBe('TEST CODE  |  AUDIT CHECKLIST')
  })

  it('reports the failure and saves nothing when the workbook cannot be built', async () => {
    vi.spyOn(workbook, 'buildWorkbook').mockImplementation(() => { throw new Error('boom') })
    await expect(exportGuidelineToExcel(guideline(), [item({})])).rejects.toThrow('boom')
    expect(saved).toHaveLength(0)
  })
})
