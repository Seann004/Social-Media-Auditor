import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/components/PdfPane', () => ({ default: () => <div>pdf pane</div> }))
vi.mock('../../../../../src/features/guidelineTracking/pdfFile', () => ({ loadPdf: vi.fn().mockResolvedValue({ sizes: [], document: {}, close: () => {} }) }))
vi.mock('../../../../../src/features/guidelineTracking/versionExcel', () => ({ exportChecklistVersion: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchTracking: vi.fn(),
  fetchKnownSources: vi.fn(),
  fetchFoundPdfs: vi.fn(),
  deleteVersion: vi.fn(),
  fetchChecklistUpdate: vi.fn(),
  startChecklistUpdate: vi.fn(),
  compareVersions: vi.fn(),
  fetchChecklistVersions: vi.fn(),
  fetchChecklistVersionItems: vi.fn(),
  editChecklistVersion: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import GuidelineVersionsPage from '../../../../../src/features/guidelineTracking/pages/GuidelineVersionsPage'
import type { ChecklistVersionList, ChecklistVersionSummary, VersionQuestion } from '../../../../../src/features/guidelineTracking/types'
import * as excel from '../../../../../src/features/guidelineTracking/versionExcel'
import { useStore } from '../../../../../src/store/useStore'
import { comparison, state, updateJob, version } from '../sample'

const api = vi.mocked(trackingApi)

const summary = (number: string, pdf: number | null, over: Partial<ChecklistVersionSummary> = {}): ChecklistVersionSummary => ({
  id: `c${number}`,
  number,
  createdAt: '2026-12-28T03:16:00Z',
  createdBy: 'Dana Admin',
  basedOn: pdf === null ? null : { versionNo: pdf, label: null, deleted: false },
  restoredFrom: null,
  itemCount: 2,
  changes: { added: 0, edited: 1, removed: 0 },
  ...over,
})

const list = (over: Partial<ChecklistVersionList> = {}): ChecklistVersionList => ({
  versions: [summary('2.0', 2), summary('1.1', 1), summary('1.0', 1, { changes: null })],
  draft: null,
  next: '2.1',
  ...over,
})

const question = (itemId: string, itemDescription: string, category = 'Age'): VersionQuestion => ({
  itemId, itemDescription, category, severity: 'major', reference: '2.1', itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null,
} as VersionQuestion)

function Address() {
  const { pathname } = useLocation()
  return <p data-testid="address">{pathname}</p>
}

function open(role: 'admin' | 'head_auditor' = 'admin') {
  useStore.setState({
    isAuthenticated: true, authToken: 't', currentUserId: 'u1',
    users: [{ id: 'u1', name: 'Test User', role, initials: 'TU', color: '' }],
    guidelines: [{ id: 'G1', name: 'Children Code', shortName: 'CC', version: '2.0', description: '', source: '', categories: [], itemCount: 0, lastUpdated: '' }],
  } as never)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/guidelines/G1/versions']}>
      <Address />
      <Routes>
        <Route path="/guidelines/:id/versions" element={<GuidelineVersionsPage />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>,
  )
  return user
}

const pdfRow = (name: RegExp) => screen.findByRole('listitem', { name })
const group = (pdf: number) => screen.findByRole('list', { name: `Checklist versions made from version ${pdf}` })

beforeEach(() => {
  vi.clearAllMocks()
  api.fetchTracking.mockResolvedValue(state({ versions: [version(3), version(2), version(1)] }))
  api.fetchKnownSources.mockResolvedValue([])
  api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [] })
  api.fetchChecklistUpdate.mockResolvedValue({ update: null })
  api.fetchChecklistVersions.mockResolvedValue(list())
})

describe('checklist versions in the version history', () => {
  it('has no separate checklist card above the history', async () => {
    open()
    await group(2)
    expect(screen.queryByRole('region', { name: 'Checklist' })).toBeNull()
  })

  it('offers a dropdown only on a PDF with checklist versions made from it, with their count', async () => {
    open()
    expect(await within(await pdfRow(/^Version 2/)).findByRole('button', { name: 'Checklist versions (1)' })).toBeInTheDocument()
    expect(within(await pdfRow(/^Version 1/)).getByRole('button', { name: 'Checklist versions (2)' })).toBeInTheDocument()
    expect(within(await pdfRow(/^Version 3/)).queryByRole('button', { name: /Checklist versions/ })).toBeNull()
  })

  it('opens the group holding the current checklist and keeps the others closed until clicked', async () => {
    const user = open()
    expect(within(await group(2)).getByRole('listitem', { name: 'Checklist v2.0' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Checklist versions made from version 1' })).toBeNull()
    const toggle = within(await pdfRow(/^Version 1/)).getByRole('button', { name: 'Checklist versions (2)' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(await group(1)).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['Checklist v1.1', 'Checklist v1.0'])
  })

  it('shows each version with Current, Restores, when, who, its changes and its questions', async () => {
    api.fetchChecklistVersions.mockResolvedValue(list({ versions: [summary('2.0', 2, { restoredFrom: '1.0' }), summary('1.0', 1, { changes: null })] }))
    open()
    const current = within(await group(2)).getByRole('listitem', { name: 'Checklist v2.0' })
    expect(within(current).getByText('Current')).toBeInTheDocument()
    expect(within(current).getByText('Restores v1.0')).toBeInTheDocument()
    expect(within(current).getByText(/1 edited · 2 questions/)).toBeInTheDocument()
    expect(within(current).getByText(/by Dana Admin/)).toBeInTheDocument()
  })

  it('shows the unsaved draft under the PDF it is made from, for admins, with a way to go on editing', async () => {
    api.fetchChecklistVersions.mockResolvedValue(list({ draft: { changes: { added: 0, edited: 1, removed: 0 }, updatedAt: '2026-12-28T04:00:00Z', madeFrom: 2 } }))
    open()
    const draft = within(await group(2)).getByRole('listitem', { name: 'Unsaved draft' })
    expect(within(draft).getByText(/1 edited/)).toBeInTheDocument()
    expect(within(draft).getByRole('link', { name: 'Continue editing' })).toHaveAttribute('href', '/guidelines/G1/checklist')
  })

  it('hides the draft and the edit buttons from a head auditor, who can still view and download', async () => {
    api.fetchChecklistVersions.mockResolvedValue(list({ draft: { changes: { added: 1, edited: 0, removed: 0 }, updatedAt: '2026-12-28T04:00:00Z', madeFrom: 2 } }))
    const user = open('head_auditor')
    const current = within(await group(2)).getByRole('listitem', { name: 'Checklist v2.0' })
    expect(screen.queryByRole('listitem', { name: 'Unsaved draft' })).toBeNull()
    expect(within(current).queryByRole('button', { name: /Edit/ })).toBeNull()
    await user.click(within(current).getByRole('button', { name: 'Download v2.0 as Excel' }))
    await waitFor(() => expect(excel.exportChecklistVersion).toHaveBeenCalledWith(expect.objectContaining({ id: 'G1' }), 'c2.0'))
  })

  it('lists the checklist versions of a guideline with no PDF in the history card', async () => {
    api.fetchTracking.mockResolvedValue(state({ source: null, versions: [], checks: [] }))
    api.fetchChecklistVersions.mockResolvedValue(list({ versions: [summary('1.1', null), summary('1.0', null, { changes: null })] }))
    const user = open()
    const history = await screen.findByRole('region', { name: 'Version history' })
    const versions = await within(history).findByRole('list', { name: 'Checklist versions' })
    expect(within(versions).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['Checklist v1.1', 'Checklist v1.0'])
    await user.click(within(versions).getByRole('button', { name: 'Edit from v1.0' }))
    await waitFor(() => expect(api.editChecklistVersion).toHaveBeenCalledWith('G1', 'c1.0'))
  })

  it('lists checklist versions with no PDF in the history on their own', async () => {
    api.fetchChecklistVersions.mockResolvedValue(list({ versions: [summary('1.1', null), summary('1.0', 9, { changes: null })] }))
    open()
    const others = await screen.findByRole('list', { name: 'Checklist versions without a PDF in this list' })
    expect(within(others).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['Checklist v1.1', 'Checklist v1.0'])
  })
})

describe('viewing a checklist version', () => {
  it('shows its questions by category, marked against the version before', async () => {
    api.fetchChecklistVersionItems.mockImplementation(async (_g, id) => (id === 'c2.0'
      ? { number: '2.0', items: [question('a', 'Is age verified?'), question('n', 'Is there a report button?', 'Safety')] }
      : { number: '1.1', items: [question('a', 'Is age checked?'), question('r', 'Is data minimised?', 'Data')] }))
    const user = open()
    await user.click(within(await group(2)).getByRole('button', { name: 'View v2.0' }))
    const dialog = await screen.findByRole('dialog', { name: 'Checklist v2.0' })
    expect(await within(dialog).findByRole('heading', { name: 'Age' })).toBeInTheDocument()
    expect(within(dialog).getByRole('heading', { name: 'Safety' })).toBeInTheDocument()
    expect(within(within(dialog).getByRole('listitem', { name: 'Is age verified?' })).getByText('Edited')).toBeInTheDocument()
    expect(within(within(dialog).getByRole('listitem', { name: 'Is there a report button?' })).getByText('New')).toBeInTheDocument()
    expect(within(within(dialog).getByRole('listitem', { name: 'Is data minimised?' })).getByText('Removed')).toBeInTheDocument()
    expect(api.fetchChecklistVersionItems).toHaveBeenCalledWith('G1', 'c1.1', expect.anything())
  })

  it('says when the questions do not load, and tries again', async () => {
    api.fetchChecklistVersionItems.mockRejectedValueOnce(new Error('Network down')).mockResolvedValue({ number: '1.0', items: [question('a', 'Is age checked?')] })
    const user = open()
    await user.click(within(await pdfRow(/^Version 1/)).getByRole('button', { name: 'Checklist versions (2)' }))
    await user.click(within(await group(1)).getByRole('button', { name: 'View v1.0' }))
    const dialog = await screen.findByRole('dialog', { name: 'Checklist v1.0' })
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Network down')
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }))
    expect(await within(dialog).findByRole('listitem', { name: 'Is age checked?' })).toBeInTheDocument()
  })
})

describe('editing from a checklist version', () => {
  it('goes straight to the editor from the current version', async () => {
    const user = open()
    await user.click(within(await group(2)).getByRole('button', { name: 'Edit from v2.0' }))
    expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/checklist')
    expect(api.editChecklistVersion).not.toHaveBeenCalled()
  })

  it('starts the draft from an older version, then opens the editor', async () => {
    api.editChecklistVersion.mockResolvedValue({} as never)
    const user = open()
    await user.click(within(await pdfRow(/^Version 1/)).getByRole('button', { name: 'Checklist versions (2)' }))
    await user.click(within(await group(1)).getByRole('button', { name: 'Edit from v1.0' }))
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/checklist'))
    expect(api.editChecklistVersion).toHaveBeenCalledWith('G1', 'c1.0')
  })

  it('says why it is refused and stays on the page', async () => {
    api.editChecklistVersion.mockRejectedValue(new Error('Save or discard your changes first.'))
    const user = open()
    await user.click(within(await pdfRow(/^Version 1/)).getByRole('button', { name: 'Checklist versions (2)' }))
    await user.click(within(await group(1)).getByRole('button', { name: 'Edit from v1.1' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Save or discard your changes first.')
    expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/versions')
  })
})

describe('an AI update of the checklist', () => {
  it('reads the checklist versions again when the PDFs change, because their numbers move', async () => {
    api.deleteVersion.mockResolvedValue({ state: state({ versions: [version(2), version(1)] }) })
    const user = open()
    await user.click(within(await pdfRow(/^Version 3/)).getByRole('button', { name: 'Delete version 3' }))
    expect(api.fetchChecklistVersions).toHaveBeenCalledTimes(1)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete version' }))
    await waitFor(() => expect(api.fetchChecklistVersions).toHaveBeenCalledTimes(2))
  })

  it('is offered on the newest PDF only, and shows on the page once it runs', async () => {
    api.compareVersions.mockResolvedValue(comparison())
    const job = updateJob({ from: { id: 'v2', versionNo: 2, label: null }, to: { id: 'v3', versionNo: 3, label: null } })
    api.startChecklistUpdate.mockResolvedValue({ update: job })
    const user = open()
    await user.click(await within(await pdfRow(/^Version 3/)).findByRole('button', { name: 'Update checklist with AI' }))
    expect(screen.getAllByRole('button', { name: 'Update checklist with AI' })).toHaveLength(1)
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByLabelText('The checklist was made from')).toHaveDisplayValue('Version 2')
    await user.click(dialog.getByRole('button', { name: 'Start update' }))
    expect(api.startChecklistUpdate).toHaveBeenCalledWith('G1', { kind: 'update', fromVersionId: 'v2', toVersionId: 'v3' })
    expect(await within(await pdfRow(/^Version 3/)).findByText(/Update running/)).toBeInTheDocument()
    expect(api.fetchChecklistVersions).toHaveBeenCalledTimes(2)
  })

  it('leads to the review when it is finished', async () => {
    api.fetchChecklistUpdate.mockResolvedValue({ update: updateJob({ status: 'review' }) })
    open()
    expect(await screen.findByRole('link', { name: 'Review changes' })).toHaveAttribute('href', '/guidelines/G1/checklist')
  })
})
