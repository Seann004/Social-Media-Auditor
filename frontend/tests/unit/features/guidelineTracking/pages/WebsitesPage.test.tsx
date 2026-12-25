import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchOverview: vi.fn(),
  fetchKnownSources: vi.fn(),
  checkNow: vi.fn(),
  previewAddress: vi.fn(),
  trackAddress: vi.fn(),
  previewNewAddress: vi.fn(),
  trackNewGuideline: vi.fn(),
  uploadVersion: vi.fn(),
  dismissPossible: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import WebsitesPage from '../../../../../src/features/guidelineTracking/pages/WebsitesPage'
import type { GuidelineOverview } from '../../../../../src/features/guidelineTracking/types'
import { useStore } from '../../../../../src/store/useStore'
import { check, state, version } from '../sample'

const api = vi.mocked(trackingApi)
const guideline = (id: string, name: string, over = {}) => ({ id, name, shortName: id, version: '1', description: '', source: '', categories: [], itemCount: 3, lastUpdated: '', ...over })
const overview = (guidelineId: string, over: Partial<GuidelineOverview> = {}): GuidelineOverview => ({
  guidelineId, versionCount: 2, latestVersionNo: 2, latestLabel: null, tracked: true, url: `https://www.${guidelineId.toLowerCase()}.test/code`, frequency: 'weekly',
  nextCheckAt: '2030-03-08T09:00:00Z', lastStatus: 'unchanged', lastDetail: 'No change since the last version.', lastCheckedAt: '2026-03-01T09:00:00Z', unreviewed: false, pendingUpdates: 0, possible: null, ...over,
})
const known = { guidelineId: 'G3', title: 'The Risk Code', publisher: 'The Commission', url: 'https://commission.test/risk.pdf', words: ['risk mitigation code'], note: null }

function Address() {
  return <p data-testid="address">{useLocation().pathname}</p>
}

const reloadLibrary = vi.fn()

function open(role: 'admin' | 'head_auditor' = 'admin') {
  useStore.setState({
    currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role, initials: 'U', color: '' }], loading: false, dbError: null, initFromDb: reloadLibrary,
    guidelines: [guideline('G1', 'Children Code'), guideline('G2', 'Privacy Code'), guideline('G3', 'Risk Mitigation Code'), guideline('COPY', 'Copy in an audit', { projectId: 'p1' })],
  } as never)
  render(
    <MemoryRouter initialEntries={['/guidelines/websites']}>
      <Address />
      <Routes><Route path="/guidelines/websites" element={<WebsitesPage />} /><Route path="*" element={null} /></Routes>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const row = (name: string) => screen.findByRole('listitem', { name })
const REFUSED = 'The website refused the automated visit (HTTP 403).'

beforeEach(() => {
  vi.resetAllMocks()
  reloadLibrary.mockResolvedValue(undefined)
  // G3 has a saved version, but nobody added its website.
  api.fetchOverview.mockResolvedValue([
    overview('G1', { unreviewed: true, pendingUpdates: 2 }), overview('G2', { lastStatus: 'failed', lastDetail: REFUSED }),
    overview('G3', { tracked: false, url: null, frequency: null, nextCheckAt: null, lastStatus: null, lastDetail: null, lastCheckedAt: null, versionCount: 1, latestVersionNo: 1 }),
  ])
  api.fetchKnownSources.mockResolvedValue([known])
})

describe('WebsitesPage', () => {
  it('lists only the websites an admin added, with their state, version and checks', async () => {
    open()
    const first = await row('Children Code')
    expect(await within(first).findByRole('link', { name: /www\.g1\.test/ })).toHaveAttribute('href', 'https://www.g1.test/code')
    expect(first).toHaveTextContent('New version')
    expect(first).toHaveTextContent('Version 2')
    expect(first).toHaveTextContent('Every week')
    expect(within(first).getByRole('link', { name: '2 checklist updates' })).toHaveAttribute('href', '/guidelines/G1/updates')
    const blocked = await row('Privacy Code')
    expect(blocked).toHaveTextContent('Could not check')
    expect(blocked).toHaveTextContent(REFUSED)
    expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('aria-label'))).toEqual(['Children Code', 'Privacy Code'])
    expect(screen.queryByText('Risk Mitigation Code')).not.toBeInTheDocument()
    expect(screen.queryByText(/Not tracked|filled in for you/)).not.toBeInTheDocument()
    expect(screen.queryByText('Copy in an audit')).not.toBeInTheDocument()
  })

  it('shows all of them, or only the ones that need something', async () => {
    api.fetchOverview.mockResolvedValue([overview('G1', { unreviewed: true }), overview('G2'), overview('G3', { tracked: false, url: null })])
    const user = open()
    await within(await row('Children Code')).findByText('New version')
    const filters = within(screen.getByRole('group', { name: 'Which websites' }))
    expect(filters.getAllByRole('button').map((b) => b.textContent)).toEqual(['All 2', 'Needs a look 1'])
    await user.click(filters.getByRole('button', { name: /^Needs a look 1/ }))
    expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('aria-label'))).toEqual(['Children Code'])
    await user.click(filters.getByRole('button', { name: /^All 2/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('says when no website is added yet, and offers to add one to an admin only', async () => {
    api.fetchOverview.mockResolvedValue([])
    open()
    expect(await screen.findByText(/No website is tracked yet/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Add website' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Check all websites' })).not.toBeInTheDocument()
  })

  it('says the same to a head auditor, without the button', async () => {
    api.fetchOverview.mockResolvedValue([])
    open('head_auditor')
    expect(await screen.findByText(/No website is tracked yet/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add website' })).not.toBeInTheDocument()
  })

  it('checks one website, and says what it found', async () => {
    api.checkNow.mockResolvedValue({ check: check({ status: 'unchanged', detail: 'No change since the last version.' }), state: state() })
    const user = open()
    await user.click(await within(await row('Privacy Code')).findByRole('button', { name: 'Check Privacy Code now' }))
    expect(api.checkNow).toHaveBeenCalledWith('G2')
    expect(await screen.findByRole('status')).toHaveTextContent('Privacy Code: No change since the last version.')
    expect(api.fetchOverview).toHaveBeenCalledTimes(2)
  })

  it('checks all tracked websites one after another, and goes on when one fails', async () => {
    let first: (value: Awaited<ReturnType<typeof api.checkNow>>) => void = () => {}
    api.checkNow.mockReturnValueOnce(new Promise((resolve) => { first = resolve })).mockRejectedValueOnce(new trackingApi.TrackingApiError(409, 'This guideline is being checked right now.'))
    const user = open()
    await within(await row('Children Code')).findByText('New version')
    await user.click(screen.getByRole('button', { name: 'Check all websites' }))
    expect(await screen.findByRole('button', { name: 'Checking 1 of 2…' })).toBeDisabled()
    expect(api.checkNow).toHaveBeenCalledTimes(1)
    first({ check: check({ status: 'new_version' }), state: state() })
    expect(await screen.findByRole('status')).toHaveTextContent('2 websites checked: 1 new version, 1 could not be checked.')
    expect(api.checkNow.mock.calls.map(([id]) => id)).toEqual(['G1', 'G2'])
  })

  describe('adding a website', () => {
    const start = async () => {
      const user = open()
      await within(await row('Children Code')).findByText('New version')
      await user.click(screen.getByRole('button', { name: 'Add website' }))
      return { user, dialog: within(screen.getByRole('dialog', { name: 'Add website' })) }
    }
    const NEW_PDF = 'https://new.test/code.pdf'

    it('links a guideline already in the library, at its official address', async () => {
      api.previewAddress.mockResolvedValue({ kind: 'pdf', url: known.url, pageCount: 9 })
      api.trackAddress.mockResolvedValue({ check: check({ status: 'first_version', detail: 'First version saved.' }), state: state() })
      const { user, dialog } = await start()
      expect(dialog.getByRole('radio', { name: 'A guideline in the library' })).toBeChecked()
      const picker = dialog.getByLabelText('Guideline')
      expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a guideline', 'Risk Mitigation Code'])
      await user.selectOptions(picker, 'G3')
      await user.click(dialog.getByRole('button', { name: 'Next' }))
      const step = within(screen.getByRole('dialog', { name: 'Track a web address' }))
      expect(step.getByText('Risk Mitigation Code')).toBeInTheDocument()
      expect(step.getByLabelText('Web address')).toHaveValue(known.url)
      await user.click(step.getByRole('button', { name: 'Open address' }))
      expect(api.previewAddress).toHaveBeenCalledWith('G3', known.url)
      await user.click(await step.findByRole('button', { name: 'Start tracking' }))
      expect(api.trackAddress).toHaveBeenCalledWith('G3', { url: known.url, mode: 'file', frequency: 'weekly' })
      expect(await screen.findByRole('status')).toHaveTextContent('Risk Mitigation Code: First version saved.')
      expect(api.fetchOverview).toHaveBeenCalledTimes(2)
      expect(reloadLibrary).not.toHaveBeenCalled()
    })

    it('asks to choose a guideline before going on', async () => {
      const { user, dialog } = await start()
      await user.click(dialog.getByRole('button', { name: 'Next' }))
      expect(dialog.getByRole('alert')).toHaveTextContent('Choose a guideline.')
      expect(screen.queryByRole('dialog', { name: 'Track a web address' })).not.toBeInTheDocument()
    })

    it('creates a guideline of my own from its website', async () => {
      api.previewNewAddress.mockResolvedValue({ kind: 'pdf', url: NEW_PDF, pageCount: 4 })
      api.trackNewGuideline.mockResolvedValue({ guidelineId: 'G9', check: check({ status: 'first_version', detail: 'First version saved.' }), state: state() })
      const { user, dialog } = await start()
      await user.click(dialog.getByRole('radio', { name: 'Create my own' }))
      const name = dialog.getByLabelText('Name of the guideline')
      await user.click(dialog.getByRole('button', { name: 'Next' }))
      expect(dialog.getByRole('alert')).toHaveTextContent('Give the guideline a name.')
      await user.type(name, '  children   CODE ')
      await user.click(dialog.getByRole('button', { name: 'Next' }))
      expect(dialog.getByRole('alert')).toHaveTextContent('A guideline called "Children Code" is already in the library.')
      await user.clear(name)
      await user.type(name, 'New Code')
      await user.click(dialog.getByRole('button', { name: 'Next' }))
      const step = within(screen.getByRole('dialog', { name: 'Track a web address' }))
      expect(step.getByText('New Code')).toBeInTheDocument()
      expect(step.getByLabelText('Web address')).toHaveValue('')
      await user.type(step.getByLabelText('Web address'), NEW_PDF)
      await user.click(step.getByRole('button', { name: 'Open address' }))
      expect(api.previewNewAddress).toHaveBeenCalledWith('New Code', NEW_PDF)
      await user.click(await step.findByRole('button', { name: 'Start tracking' }))
      expect(api.trackNewGuideline).toHaveBeenCalledWith('New Code', { url: NEW_PDF, mode: 'file', frequency: 'weekly' })
      expect(await screen.findByRole('status')).toHaveTextContent('New Code is added. First version saved.')
      expect(reloadLibrary).toHaveBeenCalled()
      expect(api.fetchOverview).toHaveBeenCalledTimes(2)
      expect(api.previewAddress).not.toHaveBeenCalled()
    })

    it('creates one for a website that keeps the app out, with reminders', async () => {
      api.previewNewAddress.mockResolvedValue({ kind: 'blocked', url: NEW_PDF, reason: REFUSED })
      api.trackNewGuideline.mockResolvedValue({ guidelineId: 'G9', check: check({ status: 'failed', detail: REFUSED }), state: state() })
      const { user, dialog } = await start()
      await user.click(dialog.getByRole('radio', { name: 'Create my own' }))
      await user.type(dialog.getByLabelText('Name of the guideline'), 'New Code')
      await user.click(dialog.getByRole('button', { name: 'Next' }))
      const step = within(screen.getByRole('dialog', { name: 'Track a web address' }))
      await user.type(step.getByLabelText('Web address'), NEW_PDF)
      await user.click(step.getByRole('button', { name: 'Open address' }))
      await user.click(await step.findByRole('button', { name: 'Track with reminders' }))
      expect(api.trackNewGuideline).toHaveBeenCalledWith('New Code', expect.objectContaining({ url: NEW_PDF, evenIfBlocked: true }))
      expect(await screen.findByRole('status')).toHaveTextContent(`New Code is added. ${REFUSED} You will get a reminder to look at the website by hand.`)
    })

    it('keeps the dialog open with the reason when the server refuses', async () => {
      api.previewNewAddress.mockResolvedValue({ kind: 'pdf', url: NEW_PDF, pageCount: 4 })
      api.trackNewGuideline.mockRejectedValue(new trackingApi.TrackingApiError(409, 'A guideline called "New Code" is already in the library.'))
      const { user, dialog } = await start()
      await user.click(dialog.getByRole('radio', { name: 'Create my own' }))
      await user.type(dialog.getByLabelText('Name of the guideline'), 'New Code')
      await user.click(dialog.getByRole('button', { name: 'Next' }))
      const step = within(screen.getByRole('dialog', { name: 'Track a web address' }))
      await user.type(step.getByLabelText('Web address'), NEW_PDF)
      await user.click(step.getByRole('button', { name: 'Open address' }))
      await user.click(await step.findByRole('button', { name: 'Start tracking' }))
      expect(await step.findByRole('alert')).toHaveTextContent('A guideline called "New Code" is already in the library.')
      expect(screen.getByRole('dialog', { name: 'Track a web address' })).toBeInTheDocument()
      expect(reloadLibrary).not.toHaveBeenCalled()
    })

    it.each([['the first step', false], ['the address step', true]])('makes nothing when cancelled at %s', async (_, onAddress) => {
      const { user, dialog } = await start()
      if (onAddress) {
        await user.selectOptions(dialog.getByLabelText('Guideline'), 'G3')
        await user.click(dialog.getByRole('button', { name: 'Next' }))
      }
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect([api.trackAddress, api.trackNewGuideline, api.previewAddress, api.previewNewAddress].map((f) => f.mock.calls.length)).toEqual([0, 0, 0, 0])
    })
  })

  describe('uploading several PDFs', () => {
    const pdf = (name: string) => new File(['%PDF-1.4'], name, { type: 'application/pdf' })

    it('matches each file to its guideline, which the admin can change, and uploads them one by one', async () => {
      api.uploadVersion.mockResolvedValueOnce({ version: version(1), state: state() }).mockRejectedValueOnce(new trackingApi.TrackingApiError(400, 'This file could not be read.'))
      const user = open()
      await within(await row('Children Code')).findByText('New version')
      await user.click(screen.getByRole('button', { name: 'Upload PDFs' }))
      const dialog = within(screen.getByRole('dialog', { name: 'Upload PDFs' }))
      await user.upload(dialog.getByLabelText(/PDF files/), [pdf('ONSA-Risk-Mitigation-Code_1.pdf'), pdf('scan0001.pdf')])
      expect(dialog.getByLabelText('Guideline of ONSA-Risk-Mitigation-Code_1.pdf')).toHaveValue('G3')
      expect(dialog.getByLabelText('Guideline of scan0001.pdf')).toHaveValue('')
      expect(dialog.getByRole('button', { name: 'Upload 1 file' })).toBeEnabled()
      await user.selectOptions(dialog.getByLabelText('Guideline of scan0001.pdf'), 'G1')
      await user.click(dialog.getByRole('button', { name: 'Upload 2 files' }))
      expect(api.uploadVersion.mock.calls.map(([id, r]) => [id, r.file.name, r.placement])).toEqual([['G3', 'ONSA-Risk-Mitigation-Code_1.pdf', 'newest'], ['G1', 'scan0001.pdf', 'newest']])
      expect(await dialog.findByText('Saved as version 1.')).toBeInTheDocument()
      expect(dialog.getByText('This file could not be read.')).toBeInTheDocument()
      // Only the failed one is left to try again.
      expect(dialog.getByRole('button', { name: 'Upload 1 file' })).toBeEnabled()
      await user.click(dialog.getByRole('button', { name: 'Done' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await waitFor(() => expect(api.fetchOverview).toHaveBeenCalledTimes(2))
    })

    it('asks for one file per guideline, because the order of the editions matters', async () => {
      const user = open()
      await within(await row('Children Code')).findByText('New version')
      await user.click(screen.getByRole('button', { name: 'Upload PDFs' }))
      const dialog = within(screen.getByRole('dialog', { name: 'Upload PDFs' }))
      await user.upload(dialog.getByLabelText(/PDF files/), [pdf('Risk Mitigation Code 2025.pdf'), pdf('Risk Mitigation Code 2023.pdf')])
      expect(await dialog.findByRole('alert')).toHaveTextContent(/Two files are for Risk Mitigation Code/)
      expect(dialog.getByRole('button', { name: 'Upload 2 files' })).toBeDisabled()
      await user.selectOptions(dialog.getByLabelText('Guideline of Risk Mitigation Code 2023.pdf'), '')
      expect(dialog.getByRole('button', { name: 'Upload 1 file' })).toBeEnabled()
    })

    it('refuses what is not a PDF', async () => {
      const user = userEvent.setup({ applyAccept: false })
      open()
      await user.click(await screen.findByRole('button', { name: 'Upload PDFs' }))
      await user.upload(screen.getByLabelText(/PDF files/), [new File(['x'], 'notes.docx')])
      expect(await screen.findByText(/notes\.docx.*not a PDF/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Upload 0/ })).toBeDisabled()
    })
  })

  it('lets a head auditor look, not change', async () => {
    open('head_auditor')
    expect(await within(await row('Children Code')).findByText('New version')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add|Check|Track|Upload/ })).not.toBeInTheDocument()
    expect(api.fetchKnownSources).not.toHaveBeenCalled()
  })

  it('says so when the guidelines themselves could not be loaded, instead of showing none', async () => {
    const again = vi.fn().mockResolvedValue(undefined)
    const user = open()
    act(() => useStore.setState({ guidelines: [], loading: false, dbError: 'The database is asleep.', initFromDb: again } as never))
    expect(await screen.findByRole('alert')).toHaveTextContent('The guidelines could not be loaded: The database is asleep.')
    expect(screen.queryByText(/No website is tracked yet/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(again).toHaveBeenCalled()
    act(() => useStore.setState({ dbError: null }))
  })

  it('says it once when the server is away, and then tries everything again', async () => {
    api.fetchOverview.mockRejectedValueOnce(new trackingApi.TrackingApiError(0, 'Could not reach the server.'))
    const again = vi.fn().mockResolvedValue(undefined)
    const user = open()
    act(() => useStore.setState({ guidelines: [], loading: false, dbError: 'Failed to fetch', initFromDb: again } as never))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(again).toHaveBeenCalled()
    expect(api.fetchOverview).toHaveBeenCalledTimes(2)
    act(() => useStore.setState({ dbError: null }))
  })

  it('offers to try again when the list does not load', async () => {
    api.fetchOverview.mockRejectedValueOnce(new trackingApi.TrackingApiError(0, 'Could not reach the server.'))
    const user = open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await within(await row('Children Code')).findByText('New version')).toBeInTheDocument()
  })

  describe('a possible new version', () => {
    const possible = { url: 'https://www.g2.test/code-v3-draft.pdf', label: 'Privacy Code version 3 draft', share: 0.32, foundAt: '2026-12-26T08:00:00Z' }
    beforeEach(() => {
      api.fetchOverview.mockResolvedValue([overview('G1'), overview('G2', { possible })])
    })

    it('is shown on its website, with the PDF and how much it keeps, and counts as needing a look', async () => {
      open()
      const it2 = await row('Privacy Code')
      expect(await within(it2).findByText('Possible new version')).toBeInTheDocument()
      expect(within(it2).getByRole('link', { name: /Privacy Code version 3 draft/ })).toHaveAttribute('href', possible.url)
      expect(within(it2).getByRole('link', { name: /Privacy Code version 3 draft/ })).toHaveAttribute('target', '_blank')
      expect(it2).toHaveTextContent("keeps 32% of the current version's text")
      expect(await row('Children Code')).not.toHaveTextContent('Possible new version')
      expect(within(screen.getByRole('group', { name: 'Which websites' })).getByRole('button', { name: /^Needs a look 1/ })).toBeInTheDocument()
    })

    it('Accept follows that PDF through the tracking, says what was found, and the box goes', async () => {
      api.trackAddress.mockResolvedValue({ check: check({ status: 'new_version', detail: 'The document changed. A new version was saved.' }), state: state() })
      const user = open()
      const it2 = await row('Privacy Code')
      api.fetchOverview.mockResolvedValue([overview('G1'), overview('G2')])
      await user.click(await within(it2).findByRole('button', { name: 'Accept' }))
      expect(api.trackAddress).toHaveBeenCalledWith('G2', { url: 'https://www.g2.test/code', mode: 'link', documentUrl: possible.url, frequency: 'weekly' })
      expect(await screen.findByRole('status')).toHaveTextContent('Privacy Code: The document changed. A new version was saved.')
      await waitFor(() => expect(screen.queryByText('Possible new version')).not.toBeInTheDocument())
    })

    it('Not this one forgets it, and the box goes', async () => {
      api.dismissPossible.mockResolvedValue({ state: state() })
      const user = open()
      const it2 = await row('Privacy Code')
      api.fetchOverview.mockResolvedValue([overview('G1'), overview('G2')])
      await user.click(await within(it2).findByRole('button', { name: 'Not this one' }))
      expect(api.dismissPossible).toHaveBeenCalledWith('G2')
      await waitFor(() => expect(screen.queryByText('Possible new version')).not.toBeInTheDocument())
    })

    it('says why when a button fails, and keeps the box', async () => {
      api.dismissPossible.mockRejectedValue(new Error('The server did not answer.'))
      const user = open()
      await user.click(await within(await row('Privacy Code')).findByRole('button', { name: 'Not this one' }))
      expect(await screen.findByRole('status')).toHaveTextContent('Privacy Code: The server did not answer.')
      expect(screen.getByText('Possible new version')).toBeInTheDocument()
    })

    it('is shown to a head auditor without the buttons', async () => {
      open('head_auditor')
      const it2 = await row('Privacy Code')
      expect(await within(it2).findByText('Possible new version')).toBeInTheDocument()
      expect(within(it2).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
      expect(within(it2).queryByRole('button', { name: 'Not this one' })).not.toBeInTheDocument()
    })

    it('lets its buttons wrap under the text on a narrow screen', async () => {
      open()
      const box = await within(await row('Privacy Code')).findByRole('group', { name: 'Possible new version' })
      expect(box.className).toMatch(/flex-wrap/)
    })
  })
})
