import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChecklistItem } from '../../../../../src/types'

const { read, sheetToJson, getDocument } = vi.hoisted(() => ({ read: vi.fn(), sheetToJson: vi.fn(), getDocument: vi.fn() }))

vi.mock('xlsx', () => ({ read, utils: { sheet_to_json: sheetToJson } }))
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument }))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'pdf.worker.js' }))
vi.mock('../../../../../src/lib/db', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/lib/db')>()),
  processTextChunk: vi.fn(),
  mergeChecklistItems: vi.fn(),
  createGuideline: vi.fn(),
}))

vi.mock('../../../../../src/features/generator/wholeDocumentApi', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/features/generator/wholeDocumentApi')>()),
  getWholeDocumentInfo: vi.fn(),
  startWholeDocument: vi.fn(),
  getWholeDocumentJob: vi.fn(),
}))

vi.mock('../../../../../src/features/guidelineTracking/api', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  uploadVersion: vi.fn(),
}))

// The store first: lib/db imports the store, so loading the store first gives it the mocked lib/db.
import { useStore } from '../../../../../src/store/useStore'
import * as db from '../../../../../src/lib/db'
import { uploadVersion } from '../../../../../src/features/guidelineTracking/api'
import * as wholeDocumentApi from '../../../../../src/features/generator/wholeDocumentApi'
import GeneratorPage from '../../../../../src/features/generator/pages/GeneratorPage'

type Row = unknown[]

function mount() {
  return render(
    <MemoryRouter initialEntries={['/generator']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/generator" element={<GeneratorPage />} />
        <Route path="/guidelines" element={<p>Guidelines list</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Uploads a spreadsheet whose first sheet holds `rows`, then runs the four parsing steps. */
async function uploadExcel(container: HTMLElement, rows: Row[], name = 'EDPB checklist.xlsx') {
  sheetToJson.mockReturnValue(rows)
  const input = container.querySelector('input[accept=".xlsx, .xls"]') as HTMLInputElement
  await userEvent.upload(input, new File(['binary'], name))
  await waitFor(() => expect(read).toHaveBeenCalled())
  await runParsingSteps()
}

/** The page animates four parsing steps on a 600 ms interval; the test ticks it by hand. */
let stepTick: (() => void) | null = null
async function runParsingSteps() {
  await waitFor(() => expect(stepTick).not.toBeNull())
  for (let i = 0; i < 4; i++) await act(async () => { stepTick?.() })
}

function pdfOf(pages: string[][]) {
  return {
    promise: Promise.resolve({
      numPages: pages.length,
      getPage: async (n: number) => ({ getTextContent: async () => ({ items: pages[n - 1].map((str) => ({ str })) }) }),
    }),
  }
}

async function uploadPdf(container: HTMLElement, name = 'Kids Code 2024.pdf') {
  await userEvent.click(screen.getByRole('button', { name: /PDF Guidelines/ }))
  const input = container.querySelector('input[accept=".pdf"]') as HTMLInputElement
  const file = new File(['%PDF'], name, { type: 'application/pdf' })
  // jsdom's File may not implement arrayBuffer; the page only hands the buffer to the (mocked) PDF reader.
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(4) })
  await userEvent.upload(input, file)
}

/** With no Claude key on the server, the PDF goes to the free Groq Quick draft after Start. */
async function uploadPdfQuick(container: HTMLElement, name?: string) {
  await uploadPdf(container, name)
  await userEvent.click(await screen.findByRole('button', { name: 'Start (Quick draft)' }))
}

const NO_KEY = { available: false, model: 'claude-sonnet-5-5', inputPerMTok: 2, outputPerMTok: 10, maxChars: 1_500_000 }

const ROW_TYPE_SHEET: Row[] = [
  ['Checklist title'],
  ['Row Type', 'Item ID', 'Item Name', 'Item Description', 'Help Text', 'Clause Reference', 'Verbatim Text'],
  ['SECTION', '1', 'Section 1 - Accounts', '', '', '', ''],
  ['SUBSECTION', '1.1', 'Age checks', '', '', '', ''],
  ['ITEM', '1.1.1', 'Age gate', 'The service must ask for age', 'Look at sign-up', 'Art. 8', 'Original clause'],
  ['SUBSECTION', '1.1.1', 'Nested', '', '', '', ''],
  ['ITEM', '1.1.1.1', 'Nested item', 'An optional setting is recommended', '', '', ''],
  ['SUBSECTION', '1.2', 'Defaults', '', '', '', ''],
  ['ITEM', '1.2.1', '', 'Location sharing is off', '', null, null],
  [],
  ['SECTION', '2', '2 Design', '', '', '', ''],
  ['ITEM', '2.1', 'Dark patterns', '', '', '', ''],
]

beforeEach(() => {
  localStorage.clear()
  // Only the page's 600 ms step timer is captured: jsdom runs animation frames on the real setInterval.
  stepTick = null
  const realSetInterval = globalThis.setInterval
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number, ...args: unknown[]) => {
    if (ms === 600) { stepTick = fn; return 0 as never }
    return realSetInterval(fn, ms, ...args)
  }) as typeof setInterval)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  read.mockReset().mockReturnValue({ SheetNames: ['Sheet1'], Sheets: { Sheet1: {} } })
  sheetToJson.mockReset()
  getDocument.mockReset()
  vi.mocked(db.processTextChunk).mockReset().mockResolvedValue({ items: [{ text: 'raw' }], _aiUsed: true })
  vi.mocked(db.mergeChecklistItems).mockReset().mockResolvedValue({
    name: 'n', shortName: 's', _aiUsed: true,
    categories: ['Age'],
    items: [
      { category: 'Age', text: 'Ask for age at sign-up', severity: 'critical', reference: 'p.2', helpText: 'Check the form', verbatimClauseText: 'Clause 2' },
      { text: 'Keep profiles private' },
    ],
  })
  vi.mocked(db.createGuideline).mockReset().mockResolvedValue(undefined as never)
  vi.mocked(wholeDocumentApi.getWholeDocumentInfo).mockReset().mockResolvedValue({ available: true, model: 'claude-sonnet-5-5', inputPerMTok: 2, outputPerMTok: 10, maxChars: 1_500_000 })
  vi.mocked(wholeDocumentApi.startWholeDocument).mockReset().mockResolvedValue({ jobId: 'job-1' })
  vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockReset()
  useStore.setState({ currentUserId: 'ad', users: [{ id: 'ad', name: 'Ada', role: 'admin', initials: 'A', color: '' }], guidelines: [], checklistItems: [] } as never)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('GeneratorPage empty state', () => {
  it('starts on the Excel tab and switches its hint text with the tab', async () => {
    mount()
    expect(screen.getByText('Framework Synthesis Area')).toBeInTheDocument()
    expect(screen.getByText(/Upload an Excel checklist \(\.xlsx\)/)).toBeInTheDocument()
    expect(screen.getByText('Select Excel File')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /PDF Guidelines/ }))
    expect(await screen.findByText(/Upload a PDF guideline on the left: Claude reads it/)).toBeInTheDocument()
    expect(screen.getByText('Select PDF Guidelines')).toBeInTheDocument()
  })
})

describe('GeneratorPage Excel import (Row Type columns)', () => {
  it('shows the parsing steps, then a guideline built from the sections, subsections and items', async () => {
    const { container } = mount()
    sheetToJson.mockReturnValue(ROW_TYPE_SHEET)
    await userEvent.upload(container.querySelector('input[accept=".xlsx, .xls"]') as HTMLInputElement, new File(['b'], 'EDPB checklist.xlsx'))
    expect(await screen.findByText('Parsing Compliance Spreadsheet')).toBeInTheDocument()
    expect(screen.getByText('Reading binary spreadsheet data...')).toBeInTheDocument()
    expect(screen.getByText('EDPB checklist.xlsx')).toBeInTheDocument()
    await waitFor(() => expect(read).toHaveBeenCalledWith(expect.anything(), { type: 'binary' }))
    await runParsingSteps()

    expect(await screen.findByText('EDPB-CHECK')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'EDPB checklist' })).toBeInTheDocument()
    expect(screen.getByText('v1.0 (Excel Import)')).toBeInTheDocument()
    expect(screen.getByText('Guideline framework imported from file EDPB checklist.xlsx.')).toBeInTheDocument()
    expect(screen.getByText('Framework Items').nextElementSibling).toHaveTextContent('4')
    expect(screen.getByText('1. The service must ask for age')).toBeInTheDocument()
    expect(screen.getByText('2. An optional setting is recommended')).toBeInTheDocument()
    expect(screen.getByText('3. Location sharing is off')).toBeInTheDocument()
    // An item with no description falls back to its name.
    expect(screen.getByText('4. Dark patterns')).toBeInTheDocument()
    // Section names lose their "Section 1 -" and "2 " prefixes; nested subsections show as a path.
    const first = screen.getByText('1. The service must ask for age').parentElement as HTMLElement
    expect(within(first).getByText('Accounts')).toBeInTheDocument()
    expect(within(first).getByText('Age checks')).toBeInTheDocument()
    const nested = screen.getByText('2. An optional setting is recommended').parentElement as HTMLElement
    expect(within(nested).getByText('Accounts → Age checks')).toBeInTheDocument()
    expect(within(nested).getByText('Nested')).toBeInTheDocument()
    const defaults = screen.getByText('3. Location sharing is off').parentElement as HTMLElement
    expect(within(defaults).getByText('Defaults')).toBeInTheDocument()
    expect(within(defaults).getByRole('button', { name: 'N/A' })).toBeInTheDocument()
    const design = screen.getByText('4. Dark patterns').parentElement as HTMLElement
    expect(within(design).getByText('Design')).toBeInTheDocument()
  })

  it('opens the help and traceability details of an item, and closes them', async () => {
    const { container } = mount()
    await uploadExcel(container, ROW_TYPE_SHEET)
    const first = (await screen.findByText('1. The service must ask for age')).parentElement as HTMLElement

    await userEvent.click(within(first).getByRole('button', { name: 'Help' }))
    expect(screen.getByText('Help & Audit Guidance')).toBeInTheDocument()
    expect(screen.getByText('Look at sign-up')).toBeInTheDocument()
    // "must" in the description makes the item critical.
    expect(screen.getByText('Critical')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(screen.queryByText('Help & Audit Guidance')).toBeNull())

    await userEvent.click(within(first).getByRole('button', { name: 'Art. 8' }))
    expect(screen.getByText('Traceability Details')).toBeInTheDocument()
    expect(screen.getByText(/Age checks -> Age gate/)).toHaveTextContent('Original clause')
  })

  it('marks optional or recommended items minor and leaves the rest major, with fallback texts in the dialog', async () => {
    const { container } = mount()
    await uploadExcel(container, ROW_TYPE_SHEET)
    const nested = (await screen.findByText('2. An optional setting is recommended')).parentElement as HTMLElement
    await userEvent.click(within(nested).getByRole('button', { name: 'Help' }))
    expect(screen.getByText('Minor')).toBeInTheDocument()
    expect(screen.getByText('No additional audit instructions provided for this item.')).toBeInTheDocument()
    // The close (X) button in the header also closes the dialog.
    await userEvent.click(screen.getByText('Help & Audit Guidance').nextElementSibling as HTMLElement)
    await waitFor(() => expect(screen.queryByText('Help & Audit Guidance')).toBeNull())

    const defaults = screen.getByText('3. Location sharing is off').parentElement as HTMLElement
    await userEvent.click(within(defaults).getByRole('button', { name: 'Help' }))
    expect(screen.getByText('Major')).toBeInTheDocument()
  })

  // BUG (GeneratorPage.tsx:294, 322): currentSectionRawName is declared as '' and never assigned, so the
  // traceability path of an item never starts with its section. Remove `.fails` once the section is recorded.
  it('starts an item\'s traceability path with its section name', async () => {
    const { container } = mount()
    await uploadExcel(container, ROW_TYPE_SHEET)
    const first = (await screen.findByText('1. The service must ask for age')).parentElement as HTMLElement
    await userEvent.click(within(first).getByRole('button', { name: 'Art. 8' }))
    expect(screen.getByText(/Age checks -> Age gate/).textContent).toContain('Section 1 - Accounts -> Age checks -> Age gate')
  })

  it('saves the guideline with its items and goes to the guidelines list', async () => {
    const { container } = mount()
    await uploadExcel(container, ROW_TYPE_SHEET)
    await userEvent.click(await screen.findByRole('button', { name: /Save as Guideline/ }))
    expect(await screen.findByText('Guidelines list')).toBeInTheDocument()
    expect(db.createGuideline).toHaveBeenCalledTimes(1)
    const { guideline, items } = vi.mocked(db.createGuideline).mock.calls[0][0]
    expect(guideline).toMatchObject({
      guidelineName: 'EDPB checklist', shortName: 'EDPB-CHECK', version: '1.0 (Excel Import)', source: 'Excel Upload', userId: 'ad',
      categories: ['Accounts > Age checks', 'Accounts > Age checks > Nested', 'Accounts > Defaults', 'Design'],
    })
    expect(items.map((i) => [i.category, i.severity, i.reference ?? null])).toEqual([
      ['Accounts > Age checks', 'critical', 'Art. 8'],
      ['Accounts > Age checks > Nested', 'minor', null],
      ['Accounts > Defaults', 'major', null],
      ['Design', 'major', null],
    ])
    expect(items[0]).toMatchObject({ text: 'The service must ask for age', helpText: 'Look at sign-up' })
    expect(useStore.getState().guidelines[0]).toMatchObject({ name: 'EDPB checklist', itemCount: 4 })
  })

  it('shows the error and keeps the result when saving fails', async () => {
    vi.mocked(db.createGuideline).mockRejectedValue(new Error('db down'))
    const { container } = mount()
    await uploadExcel(container, ROW_TYPE_SHEET)
    await userEvent.click(await screen.findByRole('button', { name: /Save as Guideline/ }))
    expect(await screen.findByText('Failed to save checklist to database: Error: db down')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save as Guideline/ })).toBeEnabled()
    expect(screen.queryByText('Guidelines list')).toBeNull()
  })

  it('Clear drops the result and the file name', async () => {
    const { container } = mount()
    await uploadExcel(container, ROW_TYPE_SHEET)
    await userEvent.click(await screen.findByRole('button', { name: 'Clear' }))
    expect(await screen.findByText('Framework Synthesis Area')).toBeInTheDocument()
    expect(screen.getByText('Select Excel File')).toBeInTheDocument()
  })
})

const TEMPLATE_HEADER: Row = ['Bil', 'Row Type', 'Item ID', 'Item Name', 'Item Description', 'Help Text', 'Answer Options', 'Findings', 'Score', 'Notes (optional)', 'Clause Reference', 'Verbatim Clause Text']
const TEMPLATE_SHEET: Row[] = [
  ['Child Protection Code'],
  TEMPLATE_HEADER,
  ['', 'SECTION', 5, 'PARENTAL CONTROLS', '', '', '', '', '', '', '5', ''],
  ['', 'SUBSECTION', 5.2, 'Parental controls', '', '', '', '', '', '', '5.2', ''],
  ['', 'GROUP', '5.2.1', 'Usability', '', '', '', '', '', '', '5.2', ''],
  [1, 'ITEM', '5.2.1.1', 'Clear tools', 'Are the parental tools clear?', 'Check each label', 'Yes/No/Partially', 'Partially', 0.5, '', '5.2', 'Clause text'],
  ['', 'SUBSECTION', '5.3', 'Review', '', '', '', '', '', '', '5.3', ''],
  [2, 'ITEM', '5.3.1', 'Tools reviewed', 'Are the parental tools reviewed?', '', 'Yes - Prohibited/ Yes - Restricted/ No', '', '', '', '5.3', ''],
  ['', 'SECTION', 2, 'SCOPE', '', '', '', '', '', '', '2', ''],
  [3, 'ITEM', 2.6, 'Prevent access', 'Is child access to harmful content prevented?', '', '', '', '', '', '2.6', ''],
]

async function saveAndGetItems() {
  await userEvent.click(await screen.findByRole('button', { name: /Save as Guideline/ }))
  await screen.findByText('Guidelines list')
  return vi.mocked(db.createGuideline).mock.calls[0][0].items
}

describe('GeneratorPage Excel import reads a Severity column', () => {
  const SEVERITY_SHEET = (cells: string[]): Row[] => [
    ['Row Type', 'Item ID', 'Item Name', 'Item Description', 'Severity'],
    ['SECTION', '1', 'Accounts'],
    ...cells.map((s, i) => ['ITEM', `1.${i + 1}`, `Item ${i + 1}`, `Is check ${i + 1} done?`, s]),
  ]

  it('uses a valid severity over the wording guess, in any capitals', async () => {
    const { container } = mount()
    await uploadExcel(container, SEVERITY_SHEET(['critical', 'MINOR']))
    const items = await saveAndGetItems()
    expect(items.map((i) => i.severity)).toEqual(['critical', 'minor'])
  })

  it('guesses from the wording when the cell is blank or not a severity', async () => {
    const { container } = mount()
    await uploadExcel(container, SEVERITY_SHEET(['', 'high']))
    const items = await saveAndGetItems()
    expect(items.map((i) => i.severity)).toEqual(['major', 'major'])
  })

  it('guesses as before when the sheet has no Severity column', async () => {
    const { container } = mount()
    await uploadExcel(container, [
      ['Row Type', 'Item ID', 'Item Name', 'Item Description'],
      ['SECTION', '1', 'Accounts'],
      ['ITEM', '1.1', 'Age', 'The service must ask for age'],
    ])
    const items = await saveAndGetItems()
    expect(items[0].severity).toBe('critical')
  })
})

describe('GeneratorPage Excel import of an exported guideline (round trip)', () => {
  /** The real styled workbook, read back by the real SheetJS the importer uses (first sheet, header: 1). */
  async function exportedRows(source: ChecklistItem[]): Promise<Row[]> {
    const { default: ExcelJS } = await import('exceljs')
    const { buildSheetLayout } = await import('../../../../../src/features/guidelines/exportRows')
    const { buildWorkbook } = await import('../../../../../src/features/guidelines/exportWorkbook')
    const realXlsx = await vi.importActual<typeof import('xlsx')>('xlsx')
    const guideline = { id: 'g', name: 'Round trip', shortName: 'RT', version: '1.0', description: '', source: '', categories: [], itemCount: 3, lastUpdated: '' }
    const buffer = await buildWorkbook(ExcelJS, buildSheetLayout(guideline, source)).xlsx.writeBuffer()
    const wb = realXlsx.read(new Uint8Array(buffer as ArrayBuffer), { type: 'array' })
    return realXlsx.utils.sheet_to_json<Row>(wb.Sheets[wb.SheetNames[0]], { header: 1 })
  }

  const source: ChecklistItem[] = [
    { id: 'a', guidelineId: 'g', category: 'SECTION 1 > Sign-up', text: 'Is age asked at sign-up?', severity: 'critical', itemCode: '1.1.1', itemName: 'Age asked', helpText: '1. Open sign-up', answerOptions: 'Yes | No | Partially', reference: 'Art. 5', verbatimClauseText: 'Age must be asked.' },
    { id: 'b', guidelineId: 'g', category: 'SECTION 1 > Sign-up', text: 'Is the age gate neutral?', severity: 'minor', itemCode: '1.1.2', itemName: 'Neutral gate', helpText: '', answerOptions: 'Yes | No', reference: '', verbatimClauseText: 'The gate must be neutral.' },
    { id: 'c', guidelineId: 'g', category: 'SECTION 2 > Profiles', text: 'Are profiles private by default?', severity: 'major', itemCode: '2.1.1', itemName: 'Private profiles', helpText: 'Check settings', reference: 'Art. 6', verbatimClauseText: 'Profiles are private.' },
  ]

  it('gives back the same items it was exported from, with default options filled in', async () => {
    const { container } = mount()
    await uploadExcel(container, await exportedRows(source))
    const items = await saveAndGetItems()
    expect(items.map((i) => ({
      text: i.text, category: i.category, helpText: i.helpText, answerOptions: i.answerOptions,
      itemCode: i.itemCode, itemName: i.itemName, severity: i.severity, reference: i.reference,
      quote: String((i as { verbatimClauseText?: string }).verbatimClauseText ?? '').split('\n').slice(1).join('\n'),
    }))).toEqual(source.map((s) => ({
      text: s.text, category: s.category, helpText: s.helpText || undefined, answerOptions: s.answerOptions ?? 'Yes | Partially | No',
      itemCode: s.itemCode, itemName: s.itemName, severity: s.severity, reference: s.reference || undefined,
      quote: s.verbatimClauseText,
    })))
  })

  it('does not turn the guide row or the summary rows into items', async () => {
    const rows = await exportedRows(source)
    expect(rows.some((r) => r[0] === 'COMPLIANCE SUMMARY')).toBe(true)
    const { container } = mount()
    await uploadExcel(container, rows)
    const items = await saveAndGetItems()
    expect(items).toHaveLength(3)
    expect(items.some((i) => /Audit question|Total Auditable|COMPLIANCE/.test(i.text))).toBe(false)
  })
})

describe('GeneratorPage Excel import keeps item details', () => {
  it('shows each item\'s number and name, and saves its number, name and answer options', async () => {
    const { container } = mount()
    await uploadExcel(container, TEMPLATE_SHEET)
    expect(await screen.findByText('5.2.1.1 · Clear tools')).toBeInTheDocument()
    expect(screen.getByText('5.3.1 · Tools reviewed')).toBeInTheDocument()
    const items = await saveAndGetItems()
    expect(items.map((i) => [i.itemCode, i.itemName, i.answerOptions])).toEqual([
      ['5.2.1.1', 'Clear tools', 'Yes/No/Partially'],
      ['5.3.1', 'Tools reviewed', 'Yes - Prohibited/ Yes - Restricted/ No'],
      ['2.6', 'Prevent access', undefined],
    ])
  })

  it('reads an Answer Options header written another way', async () => {
    const { container } = mount()
    await uploadExcel(container, [
      ['Row Type', 'Item ID', 'Item Name', 'Item Description', 'ANSWER_OPTIONS'],
      ['SECTION', '1', 'Accounts'],
      ['ITEM', '1.1', 'Age gate', 'Is age asked at sign-up?', 'Yes/No'],
    ])
    const items = await saveAndGetItems()
    expect(items[0]).toMatchObject({ itemCode: '1.1', itemName: 'Age gate', answerOptions: 'Yes/No' })
  })

  it('puts a GROUP name in the traceability path only, until the next subsection', async () => {
    const { container } = mount()
    await uploadExcel(container, TEMPLATE_SHEET)
    const items = await saveAndGetItems()
    expect(items[0].category).toBe('PARENTAL CONTROLS > Parental controls')
    expect(items[0].verbatimClauseText).toBe('PARENTAL CONTROLS -> Parental controls -> Usability -> Clear tools\nClause text')
    expect(items[1].category).toBe('PARENTAL CONTROLS > Review')
    expect(items[1].verbatimClauseText).toBe('PARENTAL CONTROLS -> Review -> Tools reviewed')
    expect(vi.mocked(db.createGuideline).mock.calls[0][0].guideline.categories).toEqual(['PARENTAL CONTROLS > Parental controls', 'PARENTAL CONTROLS > Review', 'SCOPE'])
  })

  it('leaves the Findings and Score columns out of the saved item', async () => {
    const { container } = mount()
    await uploadExcel(container, TEMPLATE_SHEET)
    const [first] = await saveAndGetItems()
    expect(Object.values(first)).not.toContain('Partially')
    expect(Object.values(first)).not.toContain(0.5)
    expect(JSON.stringify(first)).not.toContain('0.5')
  })

  it('reads answer options from the sixth column when the sheet has no header', async () => {
    const { container } = mount()
    await uploadExcel(container, [
      ['My sheet'],
      ['SECTION', '1', 'Accounts'],
      ['ITEM', '1.1.1', 'Age', 'Is age asked?', 'See the form', 'Yes/No/Not Applicable'],
    ])
    const items = await saveAndGetItems()
    expect(items[0]).toMatchObject({ itemCode: '1.1.1', itemName: 'Age', answerOptions: 'Yes/No/Not Applicable', helpText: 'See the form' })
  })
})

describe('GeneratorPage Excel import (other layouts)', () => {
  it('reads a clause-reference sheet: sections, subsections, and items built from repeated rows', async () => {
    const { container } = mount()
    await uploadExcel(container, [
      ['Clause Reference', 'Clause Text'],
      ['1', 'Consent'],
      ['1.1', 'Parental'],
      ['1.1.1', 'Parental consent'],
      ['1.1.1', 'The platform shall verify parental consent'],
      ['1.1.1', 'Check the flow'],
      ['1.1.1', 'Look at emails'],
      ['1.1.2', 'Is a minor setting optional?'],
      ['', ''],
      ['2', 'Design'],
      ['2.1.1', 'Defaults are private'],
      ['2.1.2', 'Notice', 'unused'],
      ['2.1.2', 'Notices are clear'],
    ], 'Clauses.xlsx')
    expect(await screen.findByText('1. The platform shall verify parental consent')).toBeInTheDocument()
    expect(screen.getByText('2. Is a minor setting optional?')).toBeInTheDocument()
    expect(screen.getByText('3. Defaults are private')).toBeInTheDocument()
    expect(screen.getByText('4. Notices are clear')).toBeInTheDocument()

    await userEvent.click(await screen.findByRole('button', { name: /Save as Guideline/ }))
    await screen.findByText('Guidelines list')
    const { guideline, items } = vi.mocked(db.createGuideline).mock.calls[0][0]
    expect(guideline.categories).toEqual(['Consent > Parental', 'Design'])
    expect(items.map((i) => [i.reference, i.severity, i.category])).toEqual([
      ['1.1.1', 'critical', 'Consent > Parental'],
      ['1.1.2', 'minor', 'Consent > Parental'],
      ['2.1.1', 'major', 'Design'],
      ['2.1.2', 'major', 'Design'],
    ])
    expect(items[0]).toMatchObject({ helpText: 'Check the flow\nLook at emails' })
  })

  it('reads a sheet with no header whose first column holds clause numbers', async () => {
    const { container } = mount()
    await uploadExcel(container, [
      ['1', 'Accounts'],
      ['1.0.1', 'Accounts must be private'],
    ])
    expect(await screen.findByText('1. Accounts must be private')).toBeInTheDocument()
  })

  it('falls back to fixed columns when no header is found', async () => {
    const { container } = mount()
    await uploadExcel(container, [
      ['My sheet'],
      ['SECTION', '1', 'Accounts'],
      ['SUBSECTION', '1.1', 'Sign-up'],
      ['ITEM', '1.1.1', 'Age', 'Sign-up should not nudge', 'See the form'],
      ['ITEM', '1.1.2', 'Must name', ''],
      [],
    ])
    expect(await screen.findByText('1. Sign-up should not nudge')).toBeInTheDocument()
    expect(screen.getByText('2. Must name')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save as Guideline/ }))
    await screen.findByText('Guidelines list')
    const { items } = vi.mocked(db.createGuideline).mock.calls[0][0]
    expect(items.map((i) => [i.category, i.severity])).toEqual([
      ['Accounts > Sign-up', 'minor'],
      ['Accounts > Sign-up', 'critical'],
    ])
    expect(items[0]).toMatchObject({ helpText: 'See the form' })
  })

  it('finds a Row Type header further down the sheet', async () => {
    const { container } = mount()
    await uploadExcel(container, [
      ...Array.from({ length: 11 }, () => ['note']),
      ['Row Type', 'Item ID', 'Item Name', 'Item Description', 'Help Text', 'Clause Reference'],
      ['SECTION', '1', 'Privacy'],
      ['ITEM', '1.1', 'Location', 'Location is off', '', 'Std 10'],
    ])
    expect(await screen.findByText('1. Location is off')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Std 10' })).toBeInTheDocument()
  })

  it('says when the sheet is empty', async () => {
    const { container } = mount()
    await uploadExcel(container, [])
    expect(await screen.findByText('The Excel file is empty.')).toBeInTheDocument()
  })

  it('says when the sheet holds no checklist items', async () => {
    const { container } = mount()
    await uploadExcel(container, [['Row Type', 'Item ID', 'Item Name'], ['SECTION', '1', 'Only a section']])
    expect(await screen.findByText('Could not find any checklist items in the Excel sheet.')).toBeInTheDocument()
  })

  it('says when the file cannot be read as a spreadsheet', async () => {
    read.mockImplementation(() => { throw new Error('not a zip') })
    const { container } = mount()
    sheetToJson.mockReturnValue([])
    await userEvent.upload(container.querySelector('input[accept=".xlsx, .xls"]') as HTMLInputElement, new File(['x'], 'bad.xlsx'))
    expect(await screen.findByText('Failed to parse Excel file. Ensure it is a valid .xlsx file.')).toBeInTheDocument()
    expect(screen.queryByText('Parsing Compliance Spreadsheet')).toBeNull()
  })

  it('refuses a file that is not .xlsx or .xls, even when the picker filter is set to All files (NFR-06)', async () => {
    const { container } = mount()
    // applyAccept: false acts like the user switching the file picker to "All files".
    const user = userEvent.setup({ applyAccept: false })
    await user.upload(container.querySelector('input[accept=".xlsx, .xls"]') as HTMLInputElement, new File(['plain text'], 'notes.txt', { type: 'text/plain' }))
    expect(await screen.findByText('"notes.txt" is not an Excel file. Choose a .xlsx or .xls file.')).toBeInTheDocument()
    expect(read).not.toHaveBeenCalled()
    expect(screen.queryByText('Parsing Compliance Spreadsheet')).toBeNull()
  })

  // BUG (GeneratorPage.tsx:752, 762, 844): switching tabs does not clear excelError, and the PDF tab shows the
  // same state, so an Excel parsing error appears under the PDF upload box. Remove `.fails` once it is per tab.
  it('does not show an Excel error on the PDF tab', async () => {
    read.mockImplementation(() => { throw new Error('not a zip') })
    const { container } = mount()
    await userEvent.upload(container.querySelector('input[accept=".xlsx, .xls"]') as HTMLInputElement, new File(['x'], 'bad.xlsx'))
    await screen.findByText('Failed to parse Excel file. Ensure it is a valid .xlsx file.')
    await userEvent.click(screen.getByRole('button', { name: /PDF Guidelines/ }))
    expect(screen.queryByText('Failed to parse Excel file. Ensure it is a valid .xlsx file.')).toBeNull()
  })
})

describe('GeneratorPage PDF import (Quick draft, no Claude key)', () => {
  beforeEach(() => { vi.mocked(wholeDocumentApi.getWholeDocumentInfo).mockResolvedValue(NO_KEY) })

  it('reads every page, sends each chunk to the AI without a platform, merges, and shows the result', async () => {
    getDocument.mockReturnValue(pdfOf([['Children must', 'verify age.'], ['Profiles are private.']]))
    const { container } = mount()
    await uploadPdfQuick(container)
    expect(await screen.findByText('1. Ask for age at sign-up')).toBeInTheDocument()
    expect(db.processTextChunk).toHaveBeenCalledTimes(1)
    expect(db.processTextChunk).toHaveBeenCalledWith('Children must verify age.\n\nProfiles are private.')
    expect(db.mergeChecklistItems).toHaveBeenCalledWith([{ text: 'raw' }])
    expect(screen.getByText('KIDS-CODE-20')).toBeInTheDocument()
    expect(screen.getByText('v1.0 (Llama PDF)')).toBeInTheDocument()
    expect(screen.getByText('Compliance guidelines synthesized from PDF file Kids Code 2024.pdf.')).toBeInTheDocument()
    // An item with no category is filed under General.
    const second = screen.getByText('2. Keep profiles private').parentElement as HTMLElement
    expect(within(second).getByText('General')).toBeInTheDocument()

    const first = screen.getByText('1. Ask for age at sign-up').parentElement as HTMLElement
    await userEvent.click(within(first).getByRole('button', { name: 'p.2' }))
    expect(screen.getByText('Clause 2')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await userEvent.click(within(second).getByRole('button', { name: 'N/A' }))
    expect(await screen.findByText('No verbatim clause text available.')).toBeInTheDocument()
  })

  it('shows the PDF steps with the chunk being analysed', async () => {
    getDocument.mockReturnValue(pdfOf([['Some rules.']]))
    let answer!: (v: Awaited<ReturnType<typeof db.processTextChunk>>) => void
    vi.mocked(db.processTextChunk).mockReturnValue(new Promise((r) => { answer = r }))
    const { container } = mount()
    await uploadPdfQuick(container)
    expect(await screen.findByText('Processing PDF Guidelines via Llama-3.3')).toBeInTheDocument()
    expect(await screen.findByText('Analyzing text chunk 1 of 1 (Llama-3.3)...')).toBeInTheDocument()
    expect(screen.getByText('Kids Code 2024.pdf')).toBeInTheDocument()
    await act(async () => answer({ items: [], _aiUsed: true }))
    expect(await screen.findByText('1. Ask for age at sign-up')).toBeInTheDocument()
  })

  it('splits a long document into chunks at sentence ends and analyses each one', async () => {
    const sentences = Array.from({ length: 300 }, (_, i) => `Sentence number ${i} is a rule.`)
    getDocument.mockReturnValue(pdfOf([sentences]))
    const { container } = mount()
    await uploadPdfQuick(container)
    await screen.findByText('1. Ask for age at sign-up')
    const chunks = vi.mocked(db.processTextChunk).mock.calls.map(([chunk]) => chunk)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(4000)
    expect(chunks.slice(0, -1).every((c) => c.endsWith('a rule'))).toBe(true)
    expect(chunks.join('')).toContain('Sentence number 299')
  })

  it('drops a table of contents before analysing', async () => {
    getDocument.mockReturnValue(pdfOf([['Intro text'], ['Table of Contents'], ['Age rules ..... 3'], ['Privacy    4'], ['Real rule one.'], ['Real rule two.'], ['Real rule three.']]))
    const { container } = mount()
    await uploadPdfQuick(container)
    await screen.findByText('1. Ask for age at sign-up')
    const [chunk] = vi.mocked(db.processTextChunk).mock.calls[0]
    expect(chunk).toContain('Intro text')
    expect(chunk).not.toContain('Table of Contents')
    expect(chunk).not.toContain('Age rules ..... 3')
    expect(chunk).toContain('Real rule three.')
  })

  // BUG (GeneratorPage.tsx:104-114 with 617-618): after a table of contents, removeTOC waits for three
  // non-contents lines and drops the first two. The PDF text has one line per page, so the two pages after
  // the contents are never analysed. Remove `.fails` once those lines are kept.
  it('keeps the pages that follow a table of contents', async () => {
    getDocument.mockReturnValue(pdfOf([['Table of Contents'], ['Rules ..... 2'], ['Rule A: verify age.'], ['Rule B: private by default.'], ['Rule C: no ads.']]))
    const { container } = mount()
    await uploadPdfQuick(container)
    await screen.findByText('1. Ask for age at sign-up')
    const [chunk] = vi.mocked(db.processTextChunk).mock.calls[0]
    expect(chunk).toContain('Rule A: verify age.')
  })

  it('warns, and lets the admin dismiss the warning, when the AI fell back to heuristics', async () => {
    getDocument.mockReturnValue(pdfOf([['Some rules.']]))
    vi.mocked(db.processTextChunk).mockResolvedValue({ items: [], _aiUsed: false })
    const { container } = mount()
    await uploadPdfQuick(container)
    expect(await screen.findByText('AI Engine: LLM Connection Failed')).toBeInTheDocument()
    expect(screen.getByText(/a heuristic fallback was used/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('AI Engine: LLM Connection Failed')).toBeNull()
  })

  it('refuses a file that is not a PDF and says the file type is wrong (NFR-06)', async () => {
    const { container } = mount()
    await userEvent.click(screen.getByRole('button', { name: /PDF Guidelines/ }))
    const user = userEvent.setup({ applyAccept: false })
    await user.upload(container.querySelector('input[accept=".pdf"]') as HTMLInputElement, new File(['plain text'], 'notes.txt', { type: 'text/plain' }))
    expect(await screen.findByText('"notes.txt" is not a PDF file. Choose a .pdf file.')).toBeInTheDocument()
    expect(getDocument).not.toHaveBeenCalled()
  })

  it('says when a PDF has no readable text', async () => {
    getDocument.mockReturnValue(pdfOf([['   '], ['']]))
    const { container } = mount()
    await uploadPdf(container)
    expect(await screen.findByText('Failed to extract text from PDF. Please ensure the file is not scanned/image-only.')).toBeInTheDocument()
    expect(db.processTextChunk).not.toHaveBeenCalled()
  })

  it('says when the PDF cannot be opened', async () => {
    getDocument.mockImplementation(() => ({ promise: Promise.reject(new Error('Invalid PDF')) }))
    const { container } = mount()
    await uploadPdf(container)
    expect(await screen.findByText(/Failed to extract text from PDF/)).toBeInTheDocument()
  })

  it('shows the AI error when a chunk request fails', async () => {
    getDocument.mockReturnValue(pdfOf([['Some rules.']]))
    vi.mocked(db.processTextChunk).mockRejectedValue(new Error('Groq 500'))
    const { container } = mount()
    await uploadPdfQuick(container)
    expect(await screen.findByText('Error during Llama processing: Error: Groq 500')).toBeInTheDocument()
    expect(db.mergeChecklistItems).not.toHaveBeenCalled()
  })

  it('names the guideline after the file and handles a merge with no items or categories', async () => {
    getDocument.mockReturnValue(pdfOf([['Some rules.']]))
    vi.mocked(db.mergeChecklistItems).mockResolvedValue({ name: '', shortName: '', _aiUsed: true } as never)
    const { container } = mount()
    await uploadPdfQuick(container, '--a.pdf')
    expect(await screen.findByText('Framework Items')).toBeInTheDocument()
    expect(screen.getByText('Framework Items').nextElementSibling).toHaveTextContent('0')
    expect(screen.getByText('A')).toBeInTheDocument()
  })
})

describe('GeneratorPage and version history', () => {
  beforeEach(() => { vi.mocked(wholeDocumentApi.getWholeDocumentInfo).mockResolvedValue(NO_KEY) })

  async function savePdf(name: string) {
    getDocument.mockImplementation(() => pdfOf([['The service must ask for the age of every user.']]))
    const { container } = mount()
    await uploadPdfQuick(container, name)
    await userEvent.click(await screen.findByRole('button', { name: /Save as Guideline/ }))
    await screen.findByText('Guidelines list')
  }

  it('keeps the PDF as the first version of the new guideline', async () => {
    vi.mocked(uploadVersion).mockReset().mockResolvedValue({} as never)
    await savePdf('Kids Code 2024.pdf')
    const saved = useStore.getState().guidelines[0]
    expect(uploadVersion).toHaveBeenCalledWith(saved.id, { file: expect.objectContaining({ name: 'Kids Code 2024.pdf' }), label: '', placement: 'newest', madeChecklist: true })
  })

  it('does not pull the admin back who went elsewhere while the PDF was being saved', async () => {
    let finish: (value: never) => void = () => {}
    vi.mocked(uploadVersion).mockReset().mockReturnValue(new Promise((resolve) => { finish = resolve }))
    getDocument.mockImplementation(() => pdfOf([['The service must ask for the age of every user.']]))
    const { container } = render(
      <MemoryRouter initialEntries={['/generator']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Link to="/elsewhere">Leave</Link>
        <Routes>
          <Route path="/generator" element={<GeneratorPage />} />
          <Route path="/guidelines" element={<p>Guidelines list</p>} />
          <Route path="/elsewhere" element={<p>Another page</p>} />
        </Routes>
      </MemoryRouter>,
    )
    await uploadPdfQuick(container, 'Kids Code 2024.pdf')
    await userEvent.click(await screen.findByRole('button', { name: /Save as Guideline/ }))
    await waitFor(() => expect(uploadVersion).toHaveBeenCalled())
    await userEvent.click(screen.getByRole('link', { name: 'Leave' }))
    await act(async () => finish({} as never))
    expect(screen.getByText('Another page')).toBeInTheDocument()
  })

  it('still saves the checklist when the PDF cannot be kept', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(uploadVersion).mockReset().mockRejectedValue(new Error('Storage is full.'))
    await savePdf('Kids Code 2024.pdf')
    expect(useStore.getState().guidelines[0].name).toContain('Kids Code 2024')
  })

  it('keeps no version for a spreadsheet', async () => {
    vi.mocked(uploadVersion).mockReset()
    const { container } = mount()
    await uploadExcel(container, ROW_TYPE_SHEET)
    await userEvent.click(await screen.findByRole('button', { name: /Save as Guideline/ }))
    await screen.findByText('Guidelines list')
    expect(uploadVersion).not.toHaveBeenCalled()
  })
})

describe('GeneratorPage Full document (Claude)', () => {
  const STARTED = '2026-12-21T10:00:00.000Z'
  const RESULT = {
    model: 'claude-sonnet-5-5',
    items: [
      { id: 'i1', category: 'Age', text: 'Does the service verify the age of every user?', severity: 'major' as const, reference: 'Art. 5', helpText: 'Look at sign-up', verbatimClauseText: 'Providers must verify the age of every user.', itemName: 'Repeated phone pop-ups', itemCode: '1.1', evidenceSource: 'documents' as const, answerOptions: 'Yes | Partially | No', quoteFound: true, checkKind: 'single' as const, level: 'requirement' as const, directHarm: false },
      { id: 'i2', category: 'Profiling', text: 'Is profiling of children off by default?', severity: 'critical' as const, reference: 'Art. 6', helpText: '', verbatimClauseText: 'Profiling is never allowed.', itemName: '', itemCode: '2.1', evidenceSource: 'product' as const, answerOptions: 'Yes | Partially | No | N/A', quoteFound: false, checkKind: 'single' as const, level: 'requirement' as const, directHarm: true },
      { id: 'i3', category: 'Profiling', text: 'Are ads off for children by default?', severity: 'minor' as const, reference: 'Art. 7', helpText: '', verbatimClauseText: 'Profiling is never allowed.', itemName: '', itemCode: '2.2', evidenceSource: null, answerOptions: 'Yes | Partially | No', quoteFound: true, checkKind: 'single' as const, level: 'recommendation' as const, directHarm: false },
    ],
    categories: ['Age', 'Profiling'],
    quotesNotFound: 1,
    droppedItems: 0,
    inputTokens: 53_000,
    outputTokens: 21_000,
    costUsd: 0.316,
    answeredBy: 'claude-sonnet-5',
    quality: {
      quotes: { found: 2, total: 3 },
      severalThings: [],
      repeats: [{ first: 'i1', second: 'i2' }],
      splitLists: [],
      categories: { total: 2, oneItem: ['Age'] },
      severity: { critical: 1, major: 1, minor: 1 },
    },
  }
  const PAGES = [['Contents  1', 'Article 5. Providers must', 'verify the age of every user.'], ['Article 6. Profiling of children is off by default.']]
  const FULL_TEXT = 'Contents 1 Article 5. Providers must verify the age of every user.\n\nArticle 6. Profiling of children is off by default.'

  async function chooseFullAndUpload() {
    getDocument.mockReturnValue(pdfOf(PAGES))
    const { container } = mount()
    await uploadPdf(container, 'EDPB 2.0.pdf')
    return container
  }

  it('waits for Start, then sends the whole text in one request without cutting it', async () => {
    await chooseFullAndUpload()
    expect(await screen.findByText(/Estimated cost: about \$/)).toBeInTheDocument()
    expect(screen.getByText(/2 pages/)).toBeInTheDocument()
    expect(db.processTextChunk).not.toHaveBeenCalled()
    expect(wholeDocumentApi.startWholeDocument).not.toHaveBeenCalled()
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'running', startedAt: STARTED })
    await userEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(wholeDocumentApi.startWholeDocument).toHaveBeenCalledWith(FULL_TEXT)
    expect(await screen.findByText(/Reading the whole document/)).toBeInTheDocument()
    expect(db.processTextChunk).not.toHaveBeenCalled()
    expect(db.mergeChecklistItems).not.toHaveBeenCalled()
  })

  it('shows the result with the quote warning and the cost line', async () => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'done', startedAt: STARTED, finishedAt: STARTED, result: RESULT })
    await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    expect(await screen.findByText('3 items · 1 quote not found · cost $0.32', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText('v1.0 (Claude whole document)')).toBeInTheDocument()
    const flagged = screen.getByText('2. Is profiling of children off by default?').parentElement as HTMLElement
    expect(within(flagged).getByLabelText('Quote not found in the PDF')).toBeInTheDocument()
    const fine = screen.getByText('1. Does the service verify the age of every user?').parentElement as HTMLElement
    expect(within(fine).queryByLabelText('Quote not found in the PDF')).toBeNull()
  })

  it('shows each item\'s number and name, and no empty label', async () => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'done', startedAt: STARTED, finishedAt: STARTED, result: RESULT })
    await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    expect(await screen.findByText('1.1 · Repeated phone pop-ups', {}, { timeout: 5000 })).toBeInTheDocument()
    const unnamed = screen.getByText('2. Is profiling of children off by default?')
    expect(unnamed.previousElementSibling?.textContent ?? '').not.toContain('·')
  })

  it('shows where each item\'s evidence is, and its answers', async () => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'done', startedAt: STARTED, finishedAt: STARTED, result: RESULT })
    await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    await screen.findByText('1. Does the service verify the age of every user?', {}, { timeout: 5000 })
    const card = (text: string) => screen.getByText(text).parentElement as HTMLElement
    expect(within(card('1. Does the service verify the age of every user?')).getByText('Needs company documents')).toBeInTheDocument()
    expect(within(card('1. Does the service verify the age of every user?')).getByText('Answers: Yes · Partially · No')).toBeInTheDocument()
    expect(within(card('2. Is profiling of children off by default?')).getByText('On the product')).toBeInTheDocument()
    expect(within(card('2. Is profiling of children off by default?')).getByText('Answers: Yes · Partially · No · N/A')).toBeInTheDocument()
    const untagged = card('3. Are ads off for children by default?')
    expect(within(untagged).queryByText('On the product')).toBeNull()
    expect(within(untagged).queryByText('Needs company documents')).toBeNull()
  })

  it('shows the model that answered under the cost line, then the quality checks', async () => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'done', startedAt: STARTED, finishedAt: STARTED, result: RESULT })
    await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    const cost = await screen.findByText('3 items · 1 quote not found · cost $0.32', {}, { timeout: 5000 })
    expect(cost.nextElementSibling?.textContent).toBe('Answered by claude-sonnet-5')
    const panel = screen.getByRole('region', { name: 'Quality checks' })
    expect(cost.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(panel.compareDocumentPosition(screen.getByText('1. Does the service verify the age of every user?')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(panel).getByText('1 pair (1.1/2.1)')).toBeInTheDocument()
  })

  it("shows the review's row at the top of the quality checks", async () => {
    const review = { status: 'reviewed' as const, answeredBy: 'claude-sonnet-5-5', checked: 2, split: 1, splitInto: 2, severitiesChanged: 0, ignored: 0 }
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'done', startedAt: STARTED, finishedAt: STARTED, result: { ...RESULT, review } })
    await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    const panel = await screen.findByRole('region', { name: 'Quality checks' }, { timeout: 5000 })
    const rows = within(panel).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Review')
    expect(rows[0]).toHaveTextContent('1 check split into 2')
  })

  it('puts a chip on each flagged item, and none on the others', async () => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'done', startedAt: STARTED, finishedAt: STARTED, result: RESULT })
    await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    await screen.findByText('2. Is profiling of children off by default?', {}, { timeout: 5000 })
    const card = (text: string) => screen.getByText(text).parentElement as HTMLElement
    expect(within(card('2. Is profiling of children off by default?')).getByText('May repeat 1.1')).toBeInTheDocument()
    expect(within(card('1. Does the service verify the age of every user?')).getByText('May repeat 2.1')).toBeInTheDocument()
    expect(within(card('3. Are ads off for children by default?')).queryByText(/^(May |One of |Only check)/)).toBeNull()
  })

  it('still shows the items when the server sends no quality report or answering model', async () => {
    const older: Record<string, unknown> = { ...RESULT }
    delete older.quality
    delete older.answeredBy
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'done', startedAt: STARTED, finishedAt: STARTED, result: older as never })
    await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    expect(await screen.findByText('3 items · 1 quote not found · cost $0.32', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText('2. Is profiling of children off by default?')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Quality checks' })).toBeNull()
    expect(screen.queryByText(/^Answered by/)).toBeNull()
    expect(screen.queryByText(/^May repeat/)).toBeNull()
  })

  it('saves the items with their clause text', async () => {
    vi.mocked(uploadVersion).mockReset().mockResolvedValue({} as never)
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'done', startedAt: STARTED, finishedAt: STARTED, result: RESULT })
    await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    await userEvent.click(await screen.findByRole('button', { name: /Save as Guideline/ }, { timeout: 5000 }))
    await screen.findByText('Guidelines list')
    const payload = vi.mocked(db.createGuideline).mock.calls[0][0]
    expect(payload.guideline.source).toBe('PDF Claude whole document')
    expect(payload.items.map((i) => (i as { verbatimClauseText?: string }).verbatimClauseText)).toEqual([
      'Providers must verify the age of every user.',
      'Profiling is never allowed.',
      'Profiling is never allowed.',
    ])
    const named = payload.items.map((i) => { const x = i as { itemName?: string; itemCode?: string }; return [x.itemCode, x.itemName] })
    expect(named[0]).toEqual(['1.1', 'Repeated phone pop-ups'])
    const tagged = payload.items.map((i) => { const x = i as { evidenceSource?: string | null; answerOptions?: string }; return [x.evidenceSource ?? null, x.answerOptions] })
    expect(tagged).toEqual([['documents', 'Yes | Partially | No'], ['product', 'Yes | Partially | No | N/A'], [null, 'Yes | Partially | No']])
  })

  it('shows the failure message, and Try again returns to Start', async () => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'failed', startedAt: STARTED, finishedAt: STARTED, reason: 'cut_short', message: 'The reply was cut short. Nothing was kept.' })
    await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    expect(await screen.findByText('The reply was cut short. Nothing was kept.', {}, { timeout: 5000 })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Start' })).toBeInTheDocument()
  })

  it('drops the Full document state when the admin switches to the Excel tab', async () => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'done', startedAt: STARTED, finishedAt: STARTED, result: RESULT })
    const container = await chooseFullAndUpload()
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    await screen.findByText('3 items · 1 quote not found · cost $0.32', {}, { timeout: 5000 })
    await userEvent.click(screen.getByRole('button', { name: /Excel/ }))
    await uploadExcel(container, ROW_TYPE_SHEET)
    expect(await screen.findByText('1. The service must ask for age')).toBeInTheDocument()
    expect(screen.queryByText(/quotes? not found · cost/)).toBeNull()
  })

  it('does not show the PDF Start panel on the Excel tab', async () => {
    await chooseFullAndUpload()
    await screen.findByRole('button', { name: 'Start' })
    await userEvent.click(screen.getByRole('button', { name: /Excel/ }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Start' })).toBeNull())
  })

})

describe('GeneratorPage PDF: Claude first, Groq only when Claude cannot be reached', () => {
  const STARTED = '2026-12-26T10:00:00.000Z'
  const failedJob = (reason: 'credit' | 'rate' | 'failed' | 'declined' | 'cut_short' | 'unreadable', message: string) =>
    ({ jobId: 'job-1', status: 'failed' as const, startedAt: STARTED, finishedAt: STARTED, reason, message })

  async function uploadAndStart() {
    getDocument.mockReturnValue(pdfOf([['Children must verify age.']]))
    const { container } = mount()
    await uploadPdf(container, 'Kids Code 2024.pdf')
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }))
    return container
  }

  it('offers no engine choice and says Claude reads the whole document', async () => {
    mount()
    await userEvent.click(screen.getByRole('button', { name: /PDF Guidelines/ }))
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.getByText(/Claude reads the whole document/)).toBeInTheDocument()
    expect(screen.getByText(/if Claude can't be reached, the free Groq Quick draft is used instead/)).toBeInTheDocument()
  })

  it('shows the estimate and sends nothing before Start, then sends only to Claude', async () => {
    getDocument.mockReturnValue(pdfOf([['Children must verify age.']]))
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue({ jobId: 'job-1', status: 'running', startedAt: STARTED })
    const { container } = mount()
    await uploadPdf(container)
    expect(await screen.findByText(/Estimated cost: about \$/)).toBeInTheDocument()
    expect(wholeDocumentApi.startWholeDocument).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(wholeDocumentApi.startWholeDocument).toHaveBeenCalledTimes(1)
    expect(db.processTextChunk).not.toHaveBeenCalled()
  })

  it.each([
    ['credit', 'credit used up'],
    ['rate', 'too many requests'],
    ['failed', 'no answer'],
  ] as const)('runs the Groq draft by itself when the Claude job fails with %s, and says why', async (reason, label) => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue(failedJob(reason, 'Claude said no.'))
    await uploadAndStart()
    expect(await screen.findByText('1. Ask for age at sign-up', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(db.processTextChunk).toHaveBeenCalledWith('Children must verify age.')
    expect(screen.getByText(new RegExp(`Claude couldn't be reached \\(${label}\\), so the free Quick draft \\(Groq\\) was used`))).toBeInTheDocument()
    expect(screen.queryByText('Claude said no.')).toBeNull()
  })

  it('runs the Groq draft when asking about the job cannot reach the server', async () => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockRejectedValue(new TypeError('Failed to fetch'))
    await uploadAndStart()
    expect(await screen.findByText('1. Ask for age at sign-up', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText(/Claude couldn't be reached \(no answer\)/)).toBeInTheDocument()
  })

  it.each(['declined', 'cut_short', 'unreadable'] as const)('shows the error and does not run Groq when Claude answered with %s', async (reason) => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue(failedJob(reason, `Claude answered: ${reason}.`))
    await uploadAndStart()
    expect(await screen.findByText(`Claude answered: ${reason}.`, {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(db.processTextChunk).not.toHaveBeenCalled()
  })

  it('shows the error and does not run Groq when the server refuses the document as too long', async () => {
    vi.mocked(wholeDocumentApi.startWholeDocument).mockRejectedValue(Object.assign(new Error('This document is too long.'), { status: 413 }))
    await uploadAndStart()
    expect(await screen.findByText('This document is too long.')).toBeInTheDocument()
    expect(db.processTextChunk).not.toHaveBeenCalled()
  })

  it.each([
    ['the server has no Claude key', () => vi.mocked(wholeDocumentApi.getWholeDocumentInfo).mockResolvedValue(NO_KEY)],
    ['the key check fails', () => vi.mocked(wholeDocumentApi.getWholeDocumentInfo).mockRejectedValue(new Error('offline'))],
  ])('offers the Quick draft straight away when %s, and never calls Claude', async (_label, arrange) => {
    arrange()
    getDocument.mockReturnValue(pdfOf([['Children must verify age.']]))
    const { container } = mount()
    await uploadPdf(container)
    expect(await screen.findByRole('button', { name: 'Start (Quick draft)' })).toBeInTheDocument()
    expect(screen.queryByText(/Estimated cost/)).toBeNull()
    expect(screen.getByText(/No Claude key is set on the server/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Start (Quick draft)' }))
    expect(await screen.findByText('1. Ask for age at sign-up')).toBeInTheDocument()
    expect(screen.getByText(/No Claude key is set on the server, so the free Quick draft \(Groq\) was used/)).toBeInTheDocument()
    expect(wholeDocumentApi.startWholeDocument).not.toHaveBeenCalled()
  })

  it('leaves no fallback note or Start panel behind after switching tabs', async () => {
    vi.mocked(wholeDocumentApi.getWholeDocumentJob).mockResolvedValue(failedJob('credit', 'No credit.'))
    await uploadAndStart()
    await screen.findByText('1. Ask for age at sign-up', {}, { timeout: 5000 })
    await userEvent.click(screen.getByRole('button', { name: /Excel/ }))
    await userEvent.click(screen.getByRole('button', { name: /PDF Guidelines/ }))
    expect(screen.queryByText(/Claude couldn't be reached/)).toBeNull()
    expect(screen.queryByRole('button', { name: /^Start/ })).toBeNull()
  })
})
