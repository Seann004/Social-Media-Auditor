import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/components/PdfPane', () => ({ default: () => <div>pdf pane</div> }))
vi.mock('../../../../../src/features/guidelineTracking/pdfFile', () => ({ loadPdf: vi.fn().mockResolvedValue({ sizes: [], document: {}, close: () => {} }) }))
vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchTracking: vi.fn(),
  previewAddress: vi.fn(),
  trackAddress: vi.fn(),
  stopTracking: vi.fn(),
  checkNow: vi.fn(),
  uploadVersion: vi.fn(),
  editVersion: vi.fn(),
  deleteVersion: vi.fn(),
  fetchVersionFile: vi.fn(),
  fetchUpdates: vi.fn(),
  fetchKnownSources: vi.fn(),
  fetchChecklistVersions: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import GuidelineVersionsPage from '../../../../../src/features/guidelineTracking/pages/GuidelineVersionsPage'
import { useStore } from '../../../../../src/store/useStore'
import { check, EMPTY, source, state, update, version } from '../sample'

const api = vi.mocked(trackingApi)

function Address() {
  const { pathname, search } = useLocation()
  return <p data-testid="address">{pathname + search}</p>
}

function open(role: 'admin' | 'head_auditor' = 'admin', search = '') {
  useStore.setState({
    isAuthenticated: true, authToken: 't', currentUserId: 'u1',
    users: [{ id: 'u1', name: 'Test User', role, initials: 'TU', color: '' }],
    guidelines: [{ id: 'G1', name: 'Children Code', shortName: 'CC', version: '1', description: '', source: '', categories: [], itemCount: 0, lastUpdated: '' }],
  } as never)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={[`/guidelines/G1/versions${search}`]}>
      <Address />
      <Link to="/guidelines/G2/versions?upload=1">Reminder about another</Link>
      <Routes>
        <Route path="/guidelines/:id/versions" element={<GuidelineVersionsPage />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>,
  )
  return user
}

const row = async (name: RegExp) => screen.findByRole('listitem', { name })

beforeEach(() => {
  vi.clearAllMocks()
  api.fetchTracking.mockResolvedValue(state())
  api.fetchUpdates.mockResolvedValue({ suggestions: [] })
  api.fetchKnownSources.mockResolvedValue([])
  api.fetchChecklistVersions.mockResolvedValue({ versions: [], draft: null, next: '1.0' })
})

describe('GuidelineVersionsPage', () => {
  it('shows the tracked address, how often it is checked and the last result', async () => {
    open()
    expect(await screen.findByRole('heading', { name: 'Children Code' })).toBeInTheDocument()
    const card = await screen.findByRole('region', { name: 'Official source' })
    expect(within(card).getByRole('link', { name: /regulator\.test\/guidelines/ })).toHaveAttribute('href', 'https://regulator.test/guidelines')
    expect(within(card).getByText('The code (PDF)')).toBeInTheDocument()
    expect(within(card).getByText('Every week')).toBeInTheDocument()
    expect(within(card).getByText('No change since the last version.')).toBeInTheDocument()
  })

  it('names the version a check saved by its number today, and says nothing once it is deleted', async () => {
    api.fetchTracking.mockResolvedValue(state({
      versions: [version(3, { id: 'found' }), version(1)],
      checks: [
        check({ id: 'c2', status: 'new_version', detail: 'The document changed. A new version was saved.', versionId: 'found' }),
        check({ id: 'c1', status: 'new_version', detail: 'The document changed. A new version was saved.', versionId: null }),
      ],
    }))
    open()
    const [kept, gone] = within(await screen.findByRole('region', { name: 'Website checks' })).getAllByRole('listitem')
    expect(kept).toHaveTextContent('Version 3')
    expect(gone).not.toHaveTextContent(/Version \d/)
  })

  it('lists the versions, newest first, with what changed in each', async () => {
    open()
    const rows = within(await screen.findByRole('list', { name: 'Versions' })).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent(/Version 2/)
    expect(rows[0]).toHaveTextContent('2 added · 1 reworded')
    expect(rows[0]).toHaveTextContent('12 pages')
    expect(rows[1]).toHaveTextContent(/Version 1/)
    expect(within(rows[1]).queryByRole('link', { name: /compare/i })).not.toBeInTheDocument()
  })

  it('opens the comparison with the version before', async () => {
    const user = open()
    await user.click(within(await row(/Version 2/)).getByRole('link', { name: 'Compare with version 1' }))
    expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/compare?from=v1&to=v2')
  })

  it('checks now and shows a new version at the top', async () => {
    api.checkNow.mockResolvedValue({
      check: check({ status: 'new_version', detail: 'The document changed. A new version was saved.' }),
      state: state({ versions: [version(3, { reviewedAt: null }), version(2), version(1)] }),
    })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Check now' }))
    expect(await screen.findByRole('status')).toHaveTextContent('The document changed. A new version was saved.')
    const notice = screen.getByRole('region', { name: 'New version' })
    expect(notice).toHaveTextContent('2 added · 1 reworded')
    expect(within(notice).getByRole('link', { name: 'See what changed' })).toHaveAttribute('href', '/guidelines/G1/compare?from=v2&to=v3')
  })

  it('marks a new version as reviewed', async () => {
    api.fetchTracking.mockResolvedValue(state({ versions: [version(2, { reviewedAt: null }), version(1)] }))
    api.editVersion.mockResolvedValue({ state: state() })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Mark as reviewed' }))
    expect(api.editVersion).toHaveBeenCalledWith('G1', 'v2', { reviewed: true })
    await waitFor(() => expect(screen.queryByRole('region', { name: 'New version' })).not.toBeInTheDocument())
  })

  it('says why a check failed', async () => {
    api.checkNow.mockResolvedValue({
      check: check({ status: 'failed', detail: 'The website refused the automated visit.' }),
      state: state({ source: source({ lastStatus: 'failed', lastDetail: 'The website refused the automated visit.' }) }),
    })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Check now' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The website refused the automated visit.')
  })

  it('sets up tracking from a page that links to the document', async () => {
    api.fetchTracking.mockResolvedValue(EMPTY)
    api.previewAddress.mockResolvedValue({
      kind: 'page', url: 'https://regulator.test/guidelines', title: 'Guidelines',
      documents: [{ url: 'https://regulator.test/a.pdf', label: 'Annex' }, { url: 'https://regulator.test/code.pdf', label: 'The code' }],
      suggestedUrl: 'https://regulator.test/code.pdf',
    })
    api.trackAddress.mockResolvedValue({ check: check({ status: 'first_version', detail: 'First version saved.' }), state: state({ versions: [version(1)] }) })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Web address'), 'regulator.test/guidelines')
    await user.click(within(dialog).getByRole('button', { name: 'Open address' }))
    expect(api.previewAddress).toHaveBeenCalledWith('G1', 'https://regulator.test/guidelines')
    expect(await within(dialog).findByRole('radio', { name: /The code/ })).toBeChecked()
    await user.selectOptions(within(dialog).getByLabelText('Check for changes'), 'daily')
    await user.click(within(dialog).getByRole('button', { name: 'Start tracking' }))
    expect(api.trackAddress).toHaveBeenCalledWith('G1', {
      url: 'https://regulator.test/guidelines', mode: 'link', documentUrl: 'https://regulator.test/code.pdf', frequency: 'daily',
    })
    expect(await screen.findByRole('status')).toHaveTextContent('First version saved.')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('shows which linked page a document was found on, and how many linked pages could not be opened', async () => {
    api.fetchTracking.mockResolvedValue(EMPTY)
    api.previewAddress.mockResolvedValue({
      kind: 'page', url: 'https://regulator.test/bose', title: 'BOSE',
      documents: [
        { url: 'https://regulator.test/press.pdf', label: 'Press release' },
        { url: 'https://regulator.test/guidance.pdf', label: 'Regulatory guidance', foundOn: { url: 'https://regulator.test/regulatory-guidance', title: 'Regulatory guidance page' } },
      ],
      suggestedUrl: 'https://regulator.test/guidance.pdf', unopened: 2,
    })
    api.trackAddress.mockResolvedValue({ check: check({ status: 'first_version', detail: 'First version saved.' }), state: state({ versions: [version(1)] }) })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Web address'), 'https://regulator.test/bose{Enter}')
    const deeper = await within(dialog).findByRole('radio', { name: /Regulatory guidance/ })
    expect(deeper).toBeChecked()
    expect(within(dialog).getByText('on Regulatory guidance page')).toBeInTheDocument()
    expect(within(dialog).getAllByText(/^on /)).toHaveLength(1)
    expect(within(dialog).getByText('2 linked pages could not be opened.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Start tracking' }))
    expect(api.trackAddress).toHaveBeenCalledWith('G1', {
      url: 'https://regulator.test/bose', mode: 'link', documentUrl: 'https://regulator.test/guidance.pdf', frequency: 'weekly',
    })
  })

  it('says while waiting that the linked pages are visited too', async () => {
    api.fetchTracking.mockResolvedValue(EMPTY)
    api.previewAddress.mockReturnValue(new Promise(() => {}))
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
    await user.type(screen.getByLabelText('Web address'), 'https://r.test/law{Enter}')
    expect(await screen.findByText(/Visiting the website and the pages it links to/)).toBeInTheDocument()
  })

  it('says nothing about unopened pages when every linked page opened, and says where it looked when no PDF was found', async () => {
    api.fetchTracking.mockResolvedValue(EMPTY)
    api.previewAddress.mockResolvedValue({ kind: 'page', url: 'https://r.test/law', title: 'The law', documents: [], suggestedUrl: null, unopened: 0 })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
    await user.type(screen.getByLabelText('Web address'), 'https://r.test/law{Enter}')
    expect(await screen.findByText('No PDF on this page or the pages it links to. Track its own text instead?')).toBeInTheDocument()
    expect(screen.queryByText(/could not be opened/)).not.toBeInTheDocument()
  })

  it('follows an address that is a PDF itself, or the words of a page', async () => {
    api.fetchTracking.mockResolvedValue(EMPTY)
    api.previewAddress.mockResolvedValue({ kind: 'page', url: 'https://r.test/law', title: 'The law', documents: [], suggestedUrl: null })
    api.trackAddress.mockResolvedValue({ check: check(), state: state() })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
    await user.type(screen.getByLabelText('Web address'), 'https://r.test/law{Enter}')
    expect(await screen.findByRole('radio', { name: /text of this page/i })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Start tracking' }))
    expect(api.trackAddress).toHaveBeenCalledWith('G1', { url: 'https://r.test/law', mode: 'page', frequency: 'weekly' })
  })

  it('keeps the form open and says why when the address does not work', async () => {
    api.fetchTracking.mockResolvedValue(EMPTY)
    api.previewAddress.mockRejectedValue(new trackingApi.TrackingApiError(422, 'This address was not found.'))
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
    await user.type(screen.getByLabelText('Web address'), 'https://r.test/none{Enter}')
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('This address was not found.')
    expect(screen.queryByRole('button', { name: 'Start tracking' })).not.toBeInTheDocument()
  })

  it('brings an error into view, also when the dialog is long enough to scroll', async () => {
    // Newer browsers return a promise here, which must not reach React as a clean-up function.
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockReturnValue(Promise.resolve() as never)
    api.previewAddress.mockRejectedValue(new trackingApi.TrackingApiError(422, 'This address was not found.'))
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Change' }))
    await user.click(screen.getByRole('button', { name: 'Open address' }))
    const alert = await within(screen.getByRole('dialog')).findByRole('alert')
    expect(scrolled.mock.contexts).toContain(alert)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Children Code' })).toBeInTheDocument()
    scrolled.mockRestore()
  })

  it('can be closed while a slow website is opening, because nothing is saved yet', async () => {
    api.previewAddress.mockReturnValue(new Promise(() => {}))
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Change' }))
    await user.click(screen.getByRole('button', { name: 'Open address' }))
    expect(within(screen.getByRole('dialog')).getByRole('status')).toHaveTextContent(/can take a minute/i)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('opens its dialogs with the cursor in the field to fill in', async () => {
    api.fetchTracking.mockResolvedValue(state({ source: null }))
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
    await waitFor(() => expect(screen.getByLabelText('Web address')).toHaveFocus())
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Rename version 2' }))
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
  })

  it('uploads an earlier edition', async () => {
    api.uploadVersion.mockResolvedValue({ version: version(1), state: state() })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Upload a version' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Upload' })).toBeDisabled()
    const file = new File(['%PDF-1.4'], '2020.pdf', { type: 'application/pdf' })
    await user.upload(within(dialog).getByLabelText(/PDF file/), file)
    await user.type(within(dialog).getByLabelText(/Name/), '2020 edition')
    await user.click(within(dialog).getByRole('radio', { name: /earlier than every version/i }))
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }))
    expect(api.uploadVersion).toHaveBeenCalledWith('G1', { file, label: '2020 edition', placement: 'oldest' })
  })

  it('refuses a file that is not a PDF before sending it', async () => {
    const user = userEvent.setup({ applyAccept: false })
    open()
    await user.click(await screen.findByRole('button', { name: 'Upload a version' }))
    await user.upload(screen.getByLabelText(/PDF file/), new File(['x'], 'notes.docx'))
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent(/notes\.docx.*not a PDF/)
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled()
  })

  it('renames a version', async () => {
    api.editVersion.mockResolvedValue({ state: state({ versions: [version(2, { label: '2025 edition' }), version(1)] }) })
    const user = open()
    await user.click(within(await row(/Version 2/)).getByRole('button', { name: 'Rename version 2' }))
    await user.type(within(screen.getByRole('dialog')).getByLabelText('Name'), '2025 edition{Enter}')
    expect(api.editVersion).toHaveBeenCalledWith('G1', 'v2', { label: '2025 edition' })
    expect(await screen.findByText('Version 2 · 2025 edition')).toBeInTheDocument()
  })

  it('deletes a version only after a confirmation', async () => {
    api.deleteVersion.mockResolvedValue({ state: state({ versions: [version(1)] }) })
    const user = open()
    await user.click(within(await row(/Version 2/)).getByRole('button', { name: 'Delete version 2' }))
    expect(api.deleteVersion).not.toHaveBeenCalled()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete version' }))
    expect(api.deleteVersion).toHaveBeenCalledWith('G1', 'v2')
    await waitFor(() => expect(screen.queryByRole('listitem', { name: /Version 2/ })).not.toBeInTheDocument())
  })

  it('stops tracking only after a confirmation and keeps the versions', async () => {
    api.stopTracking.mockResolvedValue({ state: state({ source: null }) })
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Stop tracking' }))
    expect(screen.getByRole('dialog')).toHaveTextContent(/versions.*stay/i)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stop tracking' }))
    expect(await screen.findByRole('button', { name: 'Track a web address' })).toBeInTheDocument()
    expect(await row(/Version 2/)).toBeInTheDocument()
  })

  it('lets a head auditor read and compare, not change', async () => {
    open('head_auditor')
    expect(await screen.findByRole('link', { name: 'Compare with version 1' })).toBeInTheDocument()
    expect(api.fetchKnownSources).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Check now|Upload|Rename|Delete|Stop|Change|reviewed/ })).not.toBeInTheDocument()
  })

  it('offers to try again when the history does not load', async () => {
    api.fetchTracking.mockRejectedValueOnce(new trackingApi.TrackingApiError(0, 'Could not reach the server.'))
    const user = open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await row(/Version 2/)).toBeInTheDocument()
  })

  describe('a website that keeps the app out', () => {
    const REASON = 'The website refused the automated visit (HTTP 403).'

    it('can be tracked for the reminders', async () => {
      api.fetchTracking.mockResolvedValue(EMPTY)
      api.previewAddress.mockResolvedValue({ kind: 'blocked', url: 'https://ico.test/code.pdf', reason: REASON })
      api.trackAddress.mockResolvedValue({ check: check({ status: 'failed', detail: REASON }), state: state({ versions: [] }) })
      const user = open()
      await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
      await user.type(screen.getByLabelText('Web address'), 'https://ico.test/code.pdf{Enter}')
      const dialog = within(screen.getByRole('dialog'))
      expect(await dialog.findByText(REASON)).toBeInTheDocument()
      expect(dialog.getByText(/get a reminder/i)).toBeInTheDocument()
      await user.click(dialog.getByRole('button', { name: 'Track with reminders' }))
      expect(api.trackAddress).toHaveBeenCalledWith('G1', { url: 'https://ico.test/code.pdf', mode: 'file', frequency: 'weekly', evenIfBlocked: true })
    })

    it('keeps the document chosen earlier when only the website is down', async () => {
      api.previewAddress.mockResolvedValue({ kind: 'blocked', url: 'https://regulator.test/guidelines', reason: REASON })
      api.trackAddress.mockResolvedValue({ check: check(), state: state() })
      const user = open()
      await user.click(await screen.findByRole('button', { name: 'Change' }))
      await user.click(screen.getByRole('button', { name: 'Open address' }))
      await user.click(await screen.findByRole('button', { name: 'Track with reminders' }))
      expect(api.trackAddress).toHaveBeenCalledWith('G1', {
        url: 'https://regulator.test/guidelines', mode: 'link', documentUrl: 'https://regulator.test/code.pdf', frequency: 'weekly', evenIfBlocked: true,
      })
    })

    it('says when the document is a copy from the Internet Archive, before and after it is saved', async () => {
      api.fetchTracking.mockResolvedValue(EMPTY)
      api.previewAddress.mockResolvedValue({ kind: 'pdf', url: 'https://ico.test/code.pdf', pageCount: 120, archivedAt: '2024-10-25T08:00:00Z' })
      api.trackAddress.mockResolvedValue({ check: check(), state: state({ versions: [version(1, { origin: 'archive', archivedAt: '2024-10-25T08:00:00Z' })] }) })
      const user = open()
      await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
      await user.type(screen.getByLabelText('Web address'), 'https://ico.test/code.pdf{Enter}')
      expect(await screen.findByText(/Internet Archive.*25 Oct 2024/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Start tracking' }))
      expect(await row(/Version 1/)).toHaveTextContent('Internet Archive copy of 25 Oct 2024')
    })

    it('opens the upload from a reminder, with the official address to look at', async () => {
      const user = open('admin', '?upload=1')
      const dialog = within(await screen.findByRole('dialog', { name: 'Upload a version' }))
      expect(dialog.getByRole('link', { name: /regulator\.test\/guidelines/ })).toHaveAttribute('href', 'https://regulator.test/guidelines')
      await user.click(dialog.getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(screen.getByTestId('address')).toHaveTextContent(/versions$/)
    })

    it('opens it for another guideline too, without what was said about the first', async () => {
      api.checkNow.mockResolvedValue({ check: check(), state: state() })
      const user = open()
      await user.click(await screen.findByRole('button', { name: 'Check now' }))
      expect(await screen.findByRole('status')).toBeInTheDocument()
      await user.click(screen.getByRole('link', { name: 'Reminder about another' }))
      expect(await screen.findByRole('dialog', { name: 'Upload a version' })).toBeInTheDocument()
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(api.fetchTracking).toHaveBeenLastCalledWith('G2', expect.anything())
    })

    it('never opens the upload for a head auditor', async () => {
      open('head_auditor', '?upload=1')
      expect(await row(/Version 2/)).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('says what takes so long when an address is slow', async () => {
    api.fetchTracking.mockResolvedValue(EMPTY)
    api.previewAddress.mockReturnValue(new Promise(() => {}))
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Track a web address' }))
    await user.type(screen.getByLabelText('Web address'), 'https://slow.test')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Open address' }))
      expect(screen.getByRole('status')).toHaveTextContent(/can take a minute/)
      act(() => void vi.advanceTimersByTime(20_000))
      expect(screen.getByRole('status')).toHaveTextContent(/still looking at the website and the pages it links to.*public archive.*few minutes/i)
    } finally {
      vi.useRealTimers()
    }
  })

  it('suggests the official address of a guideline it knows', async () => {
    api.fetchTracking.mockResolvedValue(EMPTY)
    api.fetchKnownSources.mockResolvedValue([{ guidelineId: 'G1', title: 'The Children Code', publisher: 'The Regulator', url: 'https://r.test/code.pdf', words: [], note: 'Choose the newest one.' }])
    const user = open()
    expect(await screen.findByText(/The Regulator publishes it/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Track a web address' }))
    expect(screen.getByLabelText('Web address')).toHaveValue('https://r.test/code.pdf')
    expect(within(screen.getByRole('dialog')).getByText(/The Children Code.*The Regulator/)).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByText(/Choose the newest one\./)).toBeInTheDocument()
  })

  describe('checklist updates', () => {
    it('shows how many wait, and leads to them', async () => {
      api.fetchUpdates.mockResolvedValue({ suggestions: [update(), update({ id: 's2' }), update({ id: 's3', status: 'accepted' })] })
      const user = open()
      const card = await screen.findByRole('region', { name: 'Checklist updates' })
      expect(card).toHaveTextContent('2 checklist updates wait for a decision')
      await user.click(within(card).getByRole('link', { name: 'Review updates' }))
      expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/updates')
    })

    it('says that they are being worked out, then shows them', async () => {
      const made = new Date().toISOString()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
      api.fetchTracking.mockResolvedValueOnce(state({ versions: [version(2, { preparing: true, createdAt: made }), version(1)] }))
      open()
      expect(await screen.findByText(/working out what the new version means/i)).toBeInTheDocument()
      api.fetchTracking.mockResolvedValue(state())
      api.fetchUpdates.mockResolvedValue({ suggestions: [update()] })
      await vi.advanceTimersByTimeAsync(5000)
      expect(await screen.findByText(/1 checklist update waits for a decision/)).toBeInTheDocument()
      vi.useRealTimers()
    })

    it('does not wait for work that was cut off', async () => {
      api.fetchTracking.mockResolvedValue(state({ versions: [version(2, { preparing: true }), version(1)] }))
      open()
      expect(await row(/Version 2/)).toBeInTheDocument()
      expect(screen.queryByText(/working out/i)).not.toBeInTheDocument()
    })
  })
})
