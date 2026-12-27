import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchTracking: vi.fn(),
  fetchVersionFile: vi.fn(),
  fetchChecklistVersions: vi.fn(),
  fetchChecklistVersionItems: vi.fn(),
}))
vi.mock('../../../../../src/features/guidelines/exportExcel', () => ({ exportGuidelineToExcel: vi.fn().mockResolvedValue(undefined) }))

import { fetchChecklistVersionItems, fetchChecklistVersions, fetchTracking, fetchVersionFile } from '../../../../../src/features/guidelineTracking/api'
import { exportGuidelineToExcel } from '../../../../../src/features/guidelines/exportExcel'
import DownloadMenu from '../../../../../src/features/guidelineTracking/components/DownloadMenu'

const trackingMock = vi.mocked(fetchTracking)
const fileMock = vi.mocked(fetchVersionFile)
const checklistMock = vi.mocked(fetchChecklistVersions)
const itemsMock = vi.mocked(fetchChecklistVersionItems)
const saved = (id: string, number: string, createdAt = '2026-12-01T10:00:00Z') =>
  ({ id, number, createdAt, createdBy: null, basedOn: null, restoredFrom: null, itemCount: 1, changes: null })
const GUIDELINE = { id: 'G1', name: 'Children Code', shortName: 'CC', version: '1.0 (Excel Import)', description: '', source: '', categories: [], itemCount: 1, lastUpdated: '' }
const version = (id: string, versionNo: number, label: string | null, fileName: string) =>
  ({ id, guidelineId: 'G1', versionNo, label, origin: 'upload', archivedAt: null, sourceUrl: null, fileName, pageCount: 3, fileSize: 2048, changeCounts: null, reviewedAt: null }) as never

function setup(versionCount: number, onExport = vi.fn(), version = GUIDELINE.version) {
  render(<MemoryRouter><DownloadMenu guideline={{ ...GUIDELINE, version }} versionCount={versionCount} exporting={false} onExport={onExport} /></MemoryRouter>)
  return { user: userEvent.setup(), onExport }
}

beforeEach(() => {
  trackingMock.mockReset()
  fileMock.mockReset()
  itemsMock.mockReset()
  vi.mocked(exportGuidelineToExcel).mockClear()
  checklistMock.mockReset().mockResolvedValue({ versions: [], draft: null, next: '1.0' })
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
})

const ITEM = { itemId: 'a', itemDescription: 'Is age checked?', category: 'Age', severity: 'major', reference: null, itemName: null, helpText: null, answerOptions: null, verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null }

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
  return within(await screen.findByRole('dialog', { name: 'Download Children Code' }))
}
const optionsOf = (select: HTMLElement) => [...(select as HTMLSelectElement).options].map((o) => o.textContent)

describe('DownloadMenu', () => {
  it('exports to Excel straight away when the guideline has no PDFs and is still on checklist v1.0', async () => {
    const { user, onExport } = setup(0)
    await user.click(screen.getByRole('button', { name: 'Export Children Code to Excel' }))
    expect(onExport).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers a File dropdown (Excel or PDF) and a Version dropdown of the chosen file\'s versions, newest first', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [version('v2', 2, 'Edition 2.0', 'b.pdf'), version('v1', 1, null, 'a.pdf')] })
    checklistMock.mockResolvedValue({ versions: [saved('c12', '1.2', '2026-12-20T10:00:00Z'), saved('c10', '1.0')], draft: null, next: '1.3' })
    const { user } = setup(2, vi.fn(), '1.2')
    const panel = await openPanel(user)
    expect(optionsOf(panel.getByLabelText('File'))).toEqual(['Checklist (Excel)', 'Document (PDF)'])
    await waitFor(() => expect(optionsOf(panel.getByLabelText('Version'))).toEqual([expect.stringMatching(/^v1\.2 · current/), expect.stringMatching(/^v1\.0 · /)]))
    await user.selectOptions(panel.getByLabelText('File'), 'Document (PDF)')
    expect(optionsOf(panel.getByLabelText('Version'))).toEqual([expect.stringContaining('Edition 2.0'), expect.stringContaining('Version 1')])
    expect(panel.getByRole('link', { name: 'All checklist versions' })).toHaveAttribute('href', '/guidelines/G1/checklist')
  })

  it('exports the current checklist as today when it is chosen', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [version('v1', 1, null, 'a.pdf')] })
    checklistMock.mockResolvedValue({ versions: [saved('c12', '1.2'), saved('c10', '1.0')], draft: null, next: '1.3' })
    const { user, onExport } = setup(1, vi.fn(), '1.2')
    const panel = await openPanel(user)
    await waitFor(() => expect(panel.getByLabelText('Version')).toBeEnabled())
    await user.click(panel.getByRole('button', { name: 'Download' }))
    expect(onExport).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('exports an older checklist version from its own questions, with its number', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    checklistMock.mockResolvedValue({ versions: [saved('c12', '1.2'), saved('c10', '1.0')], draft: null, next: '1.3' })
    itemsMock.mockResolvedValue({ number: '1.0', items: [ITEM] })
    const { user, onExport } = setup(1, vi.fn(), '1.2')
    const panel = await openPanel(user)
    await waitFor(() => expect(panel.getByLabelText('Version')).toBeEnabled())
    await user.selectOptions(panel.getByLabelText('Version'), 'c10')
    await user.click(panel.getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(exportGuidelineToExcel).toHaveBeenCalled())
    const [guideline, items] = vi.mocked(exportGuidelineToExcel).mock.calls[0]
    expect(guideline).toMatchObject({ id: 'G1', version: '1.0' })
    expect(items).toEqual([expect.objectContaining({ id: 'a', text: 'Is age checked?' })])
    expect(itemsMock).toHaveBeenCalledWith('G1', 'c10')
    expect(onExport).not.toHaveBeenCalled()
  })

  it('downloads the chosen PDF version under its own file name', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [version('v2', 2, null, 'second.pdf'), version('v1', 1, null, 'first.pdf')] })
    fileMock.mockResolvedValue(new Uint8Array([1, 2, 3]))
    const clicked: string[] = []
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download) })
    const { user } = setup(2)
    const panel = await openPanel(user)
    await user.selectOptions(panel.getByLabelText('File'), 'Document (PDF)')
    await waitFor(() => expect(panel.getByLabelText('Version')).toBeEnabled())
    await user.selectOptions(panel.getByLabelText('Version'), 'v1')
    await user.click(panel.getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(clicked).toEqual(['first.pdf']))
    expect(fileMock).toHaveBeenCalledWith('G1', 'v1')
    spy.mockRestore()
  })

  it('says there are no saved PDFs, and greys out Download', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    checklistMock.mockResolvedValue({ versions: [saved('c11', '1.1'), saved('c10', '1.0')], draft: null, next: '1.2' })
    const { user } = setup(0, vi.fn(), '1.1')
    const panel = await openPanel(user)
    await user.selectOptions(panel.getByLabelText('File'), 'Document (PDF)')
    expect(await panel.findByText('No saved versions.')).toBeInTheDocument()
    expect(panel.getByRole('button', { name: 'Download' })).toBeDisabled()
  })

  it('says so when the PDF versions cannot be loaded, and still offers the checklist', async () => {
    trackingMock.mockRejectedValue(new Error('Server down'))
    const { user, onExport } = setup(2)
    const panel = await openPanel(user)
    await user.selectOptions(panel.getByLabelText('File'), 'Document (PDF)')
    expect(await panel.findByText("Couldn't load the versions.")).toBeInTheDocument()
    expect(panel.getByRole('button', { name: 'Download' })).toBeDisabled()
    await user.selectOptions(panel.getByLabelText('File'), 'Checklist (Excel)')
    await user.click(panel.getByRole('button', { name: 'Download' }))
    expect(onExport).toHaveBeenCalledTimes(1)
  })

  it('offers today\'s checklist when the checklist versions cannot be loaded', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    checklistMock.mockRejectedValue(new Error('down'))
    const { user, onExport } = setup(1)
    const panel = await openPanel(user)
    await waitFor(() => expect(optionsOf(panel.getByLabelText('Version'))).toEqual(['Current checklist']))
    await user.click(panel.getByRole('button', { name: 'Download' }))
    expect(onExport).toHaveBeenCalledTimes(1)
  })

  it('says so when a download fails, and keeps the panel open to try again', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [version('v1', 1, null, 'a.pdf')] })
    fileMock.mockRejectedValue(new Error('Gone'))
    const { user } = setup(1)
    const panel = await openPanel(user)
    await user.selectOptions(panel.getByLabelText('File'), 'Document (PDF)')
    await waitFor(() => expect(panel.getByLabelText('Version')).toBeEnabled())
    await user.click(panel.getByRole('button', { name: 'Download' }))
    expect(await panel.findByText("Couldn't download that version. Try again.")).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('draws the panel on top of the page, so the card it sits in cannot cut it off', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    const { user } = setup(1)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    const panel = await screen.findByRole('dialog')
    expect(panel.parentElement).toBe(document.body)
    expect(panel.style.position).toBe('fixed')
  })

  it('stays inside a narrow phone screen, even when its button is far from the right edge', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    const width = window.innerWidth
    window.innerWidth = 390
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 400, bottom: 430, left: 214, right: 244, width: 30, height: 30, x: 214, y: 400, toJSON: () => ({}) })
    const { user } = setup(1)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    const panel = await screen.findByRole('dialog')
    const right = parseFloat(panel.style.right)
    const panelWidth = parseFloat(panel.style.width)
    expect(panelWidth).toBeLessThanOrEqual(390 - 16)
    expect(390 - right - panelWidth).toBeGreaterThanOrEqual(8)
    rect.mockRestore()
    window.innerWidth = width
  })

  it('closes when the page scrolls', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    const { user } = setup(1)
    await openPanel(user)
    window.dispatchEvent(new Event('scroll'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('closes on Escape', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    const { user } = setup(1)
    await openPanel(user)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
