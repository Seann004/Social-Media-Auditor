import { render, screen, waitFor } from '@testing-library/react'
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

describe('DownloadMenu', () => {
  it('exports to Excel straight away when the guideline has no PDFs and is still on checklist v1.0', async () => {
    const { user, onExport } = setup(0)
    await user.click(screen.getByRole('button', { name: 'Export Children Code to Excel' }))
    expect(onExport).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('lists the Excel checklist and every saved version, newest first', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [version('v2', 2, 'Edition 2.0', 'b.pdf'), version('v1', 1, null, 'a.pdf')] })
    const { user } = setup(2)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('Checklist (Excel)'),
      expect.stringContaining('Edition 2.0'),
      expect.stringContaining('Version 1'),
    ])
  })

  it('exports the checklist from the menu', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [version('v1', 1, null, 'a.pdf')] })
    const { user, onExport } = setup(1)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    await user.click(await screen.findByRole('menuitem', { name: /Checklist \(Excel\)/ }))
    expect(onExport).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('downloads the chosen version as a PDF under its own file name', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [version('v2', 2, null, 'second.pdf'), version('v1', 1, null, 'first.pdf')] })
    fileMock.mockResolvedValue(new Uint8Array([1, 2, 3]))
    const clicked: string[] = []
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download) })
    const { user } = setup(2)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    await user.click(await screen.findByRole('menuitem', { name: /Version 1/ }))
    await waitFor(() => expect(clicked).toEqual(['first.pdf']))
    expect(fileMock).toHaveBeenCalledWith('G1', 'v1')
    spy.mockRestore()
  })

  it('says so when the versions cannot be loaded, and still offers the checklist', async () => {
    trackingMock.mockRejectedValue(new Error('Server down'))
    const { user } = setup(2)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    expect(await screen.findByText("Couldn't load the versions.")).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Checklist \(Excel\)/ })).toBeTruthy()
  })

  it('says so when a version download fails', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [version('v1', 1, null, 'a.pdf')] })
    fileMock.mockRejectedValue(new Error('Gone'))
    const { user } = setup(1)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    await user.click(await screen.findByRole('menuitem', { name: /Version 1/ }))
    expect(await screen.findByText("Couldn't download that version. Try again.")).toBeTruthy()
  })

  it('draws the menu on top of the page, so the card it sits in cannot cut it off', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    const { user } = setup(1)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    const menu = await screen.findByRole('menu')
    expect(menu.parentElement).toBe(document.body)
    expect(menu.style.position).toBe('fixed')
  })

  it('closes when the page scrolls', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    const { user } = setup(1)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    await screen.findByRole('menu')
    window.dispatchEvent(new Event('scroll'))
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })

  it('closes on Escape', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    const { user } = setup(1)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    await screen.findByRole('menu')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('lists the current checklist version, then the older ones, then the PDFs, and links to all checklist versions', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [version('v1', 1, null, 'a.pdf')] })
    checklistMock.mockResolvedValue({ versions: [saved('c12', '1.2'), saved('c10', '1.0')], draft: null, next: '1.3' })
    const { user } = setup(1, vi.fn(), '1.2 (Excel Import)')
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    await screen.findByRole('menuitem', { name: /Checklist v1\.0/ })
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      expect.stringContaining('Checklist v1.2'),
      expect.stringContaining('Checklist v1.0'),
      expect.stringContaining('Version 1'),
    ])
    expect(screen.getByRole('menuitem', { name: /Checklist v1\.2/ })).toHaveTextContent('Current')
    expect(screen.getByRole('link', { name: 'All checklist versions' })).toHaveAttribute('href', '/guidelines/G1/checklist')
  })

  it('opens the menu without PDFs once the checklist is past v1.0', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    checklistMock.mockResolvedValue({ versions: [saved('c11', '1.1'), saved('c10', '1.0')], draft: null, next: '1.2' })
    const onExport = vi.fn()
    const { user } = setup(0, onExport, '1.1')
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    expect(await screen.findByRole('menuitem', { name: /Checklist v1\.0/ })).toBeInTheDocument()
    expect(onExport).not.toHaveBeenCalled()
  })

  it('exports the current version as today, and an older one from its own questions with its number', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    checklistMock.mockResolvedValue({ versions: [saved('c12', '1.2'), saved('c10', '1.0')], draft: null, next: '1.3' })
    itemsMock.mockResolvedValue({ number: '1.0', items: [{ itemId: 'a', itemDescription: 'Is age checked?', category: 'Age', severity: 'major', reference: null, itemName: null, helpText: null, answerOptions: null, verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null }] })
    const onExport = vi.fn()
    const { user } = setup(1, onExport, '1.2')
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    await user.click(await screen.findByRole('menuitem', { name: /Checklist v1\.2/ }))
    expect(onExport).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    await user.click(await screen.findByRole('menuitem', { name: /Checklist v1\.0/ }))
    await waitFor(() => expect(exportGuidelineToExcel).toHaveBeenCalled())
    const [guideline, items] = vi.mocked(exportGuidelineToExcel).mock.calls[0]
    expect(guideline).toMatchObject({ id: 'G1', version: '1.0' })
    expect(items).toEqual([expect.objectContaining({ id: 'a', text: 'Is age checked?' })])
    expect(itemsMock).toHaveBeenCalledWith('G1', 'c10')
  })

  it('says so when an older checklist version cannot be downloaded', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    checklistMock.mockResolvedValue({ versions: [saved('c12', '1.2'), saved('c10', '1.0')], draft: null, next: '1.3' })
    itemsMock.mockRejectedValue(new Error('down'))
    const { user } = setup(1, vi.fn(), '1.2')
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    await user.click(await screen.findByRole('menuitem', { name: /Checklist v1\.0/ }))
    expect(await screen.findByText("Couldn't download that version. Try again.")).toBeTruthy()
  })

  it('still offers today\'s checklist when the checklist versions cannot be loaded', async () => {
    trackingMock.mockResolvedValue({ source: null, checks: [], versions: [] })
    checklistMock.mockRejectedValue(new Error('down'))
    const { user } = setup(1)
    await user.click(screen.getByRole('button', { name: 'Download Children Code' }))
    expect(await screen.findByRole('menuitem', { name: /Checklist \(Excel\)/ })).toBeInTheDocument()
  })
})
