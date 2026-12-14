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
  uploadVersion: vi.fn(),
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
  nextCheckAt: '2030-03-08T09:00:00Z', lastStatus: 'unchanged', lastDetail: 'No change since the last version.', lastCheckedAt: '2026-03-01T09:00:00Z', unreviewed: false, pendingUpdates: 0, ...over,
})
const known = { guidelineId: 'G3', title: 'The Risk Code', publisher: 'The Commission', url: 'https://commission.test/risk.pdf', words: ['risk mitigation code'], note: null }

function Address() {
  return <p data-testid="address">{useLocation().pathname}</p>
}

function open(role: 'admin' | 'head_auditor' = 'admin') {
  useStore.setState({
    currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role, initials: 'U', color: '' }], loading: false,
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
  api.fetchOverview.mockResolvedValue([overview('G1', { unreviewed: true, pendingUpdates: 2 }), overview('G2', { lastStatus: 'failed', lastDetail: REFUSED })])
  api.fetchKnownSources.mockResolvedValue([known])
})

describe('WebsitesPage', () => {
  it('lists every library guideline with its website, state, version and checks', async () => {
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
    const untracked = await row('Risk Mitigation Code')
    expect(untracked).toHaveTextContent('Not tracked')
    expect(untracked).toHaveTextContent('No version yet')
    expect(screen.queryByText('Copy in an audit')).not.toBeInTheDocument()
  })

  it('shows only the ones that need something, or are not tracked', async () => {
    const user = open()
    await within(await row('Children Code')).findByText('New version')
    const filters = within(screen.getByRole('group', { name: 'Which guidelines' }))
    await user.click(filters.getByRole('button', { name: /^Needs a look 2/ }))
    expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('aria-label'))).toEqual(['Children Code', 'Privacy Code'])
    await user.click(filters.getByRole('button', { name: /^Not tracked 1/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    await user.click(filters.getByRole('button', { name: /^All 3/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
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

  it('starts tracking at the official address', async () => {
    api.previewAddress.mockResolvedValue({ kind: 'pdf', url: known.url, pageCount: 9 })
    api.trackAddress.mockResolvedValue({ check: check({ status: 'first_version', detail: 'First version saved.' }), state: state() })
    const user = open()
    const untracked = await row('Risk Mitigation Code')
    expect(await within(untracked).findByText(/The Commission/)).toBeInTheDocument()
    await user.click(within(untracked).getByRole('button', { name: 'Track Risk Mitigation Code' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('Risk Mitigation Code')).toBeInTheDocument()
    expect(dialog.getByLabelText('Web address')).toHaveValue(known.url)
    await user.click(dialog.getByRole('button', { name: 'Open address' }))
    await user.click(await dialog.findByRole('button', { name: 'Start tracking' }))
    expect(api.trackAddress).toHaveBeenCalledWith('G3', { url: known.url, mode: 'file', frequency: 'weekly' })
    expect(await screen.findByRole('status')).toHaveTextContent('Risk Mitigation Code: First version saved.')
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
    expect(screen.queryByRole('button', { name: /Check|Track|Upload/ })).not.toBeInTheDocument()
    expect(api.fetchKnownSources).not.toHaveBeenCalled()
  })

  it('says so when the guidelines themselves could not be loaded, instead of showing none', async () => {
    const again = vi.fn().mockResolvedValue(undefined)
    const user = open()
    act(() => useStore.setState({ guidelines: [], loading: false, dbError: 'The database is asleep.', initFromDb: again } as never))
    expect(await screen.findByRole('alert')).toHaveTextContent('The guidelines could not be loaded: The database is asleep.')
    expect(screen.queryByText('No guideline here.')).not.toBeInTheDocument()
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
})
