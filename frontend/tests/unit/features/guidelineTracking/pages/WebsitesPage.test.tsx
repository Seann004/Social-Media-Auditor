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
  setFrequency: vi.fn(),
  previewNewAddress: vi.fn(),
  trackNewGuideline: vi.fn(),
  uploadVersion: vi.fn(),
  createGuidelineFromPdf: vi.fn(),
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
  nextCheckAt: '2030-03-08T09:00:00Z', lastStatus: 'unchanged', lastDetail: 'No change since the last version.', lastCheckedAt: '2026-03-01T09:00:00Z', unreviewed: false, waitingPdfs: 0, ...over,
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
    overview('G1', { unreviewed: true }), overview('G2', { lastStatus: 'failed', lastDetail: REFUSED }),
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
    expect(filters.getAllByRole('button').map((b) => b.textContent)).toEqual(['All 2', 'Needs a look 1', 'No website 1'])
    await user.click(filters.getByRole('button', { name: /^Needs a look 1/ }))
    expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('aria-label'))).toEqual(['Children Code'])
    await user.click(filters.getByRole('button', { name: /^All 2/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('says that a PDF waits instead of "Up to date", next to a failed check as well', async () => {
    api.fetchOverview.mockResolvedValue([overview('G1', { waitingPdfs: 1 }), overview('G2', { waitingPdfs: 2, lastStatus: 'failed', lastDetail: REFUSED }), overview('G3')])
    open()
    const waits = await row('Children Code')
    expect(await within(waits).findByRole('link', { name: '1 PDF to look at' })).toHaveAttribute('href', '/guidelines/G1/versions')
    expect(waits).not.toHaveTextContent('Up to date')
    expect(await row('Privacy Code')).toHaveTextContent(/Could not check.*2 PDFs to look at/)
    expect(await row('Risk Mitigation Code')).toHaveTextContent('Up to date')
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

  it('changes how often one website is checked', async () => {
    api.setFrequency.mockResolvedValue({ state: state() })
    const user = open()
    await user.selectOptions(await within(await row('Privacy Code')).findByRole('combobox', { name: 'How often Privacy Code is checked' }), 'Only when I check')
    expect(api.setFrequency).toHaveBeenCalledWith('G2', 'manual')
    await waitFor(() => expect(api.fetchOverview).toHaveBeenCalledTimes(2))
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

  it.each([
    ['one has a PDF that waits', [1, 0], '2 websites checked: 1 has PDFs to look at.'],
    ['both have', [1, 3], '2 websites checked: 2 have PDFs to look at.'],
    ['nothing waits', [0, 0], '2 websites checked: nothing new.'],
  ])('sums up a check of all websites when %s', async (_, [first, second], text) => {
    api.checkNow.mockResolvedValue({ check: check({ status: 'unchanged' }), state: state() })
    api.fetchOverview.mockResolvedValueOnce([overview('G1'), overview('G2')]).mockResolvedValue([overview('G1', { waitingPdfs: first }), overview('G2', { waitingPdfs: second })])
    const user = open()
    await within(await row('Children Code')).findByText('Up to date')
    await user.click(screen.getByRole('button', { name: 'Check all websites' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text))
  })

  it('names the PDFs that wait and the check that failed in one sentence', async () => {
    api.checkNow.mockResolvedValueOnce({ check: check({ status: 'unchanged' }), state: state() }).mockResolvedValueOnce({ check: check({ status: 'failed' }), state: state() })
    api.fetchOverview.mockResolvedValue([overview('G1', { waitingPdfs: 1 }), overview('G2')])
    const user = open()
    await within(await row('Children Code')).findByText('1 PDF to look at')
    await user.click(screen.getByRole('button', { name: 'Check all websites' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('2 websites checked: 1 has PDFs to look at, 1 could not be checked.'))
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

    it.each([
      ['a new guideline', 'button'],
      ['a guideline in the library', 'link'],
    ] as const)('does not add a website that keeps the app out, for %s', async (_, way) => {
      const blocked = { kind: 'blocked' as const, url: NEW_PDF, problem: 'refused' as const, reason: REFUSED }
      api.previewNewAddress.mockResolvedValue(blocked)
      api.previewAddress.mockResolvedValue(blocked)
      const { user, dialog } = await start()
      if (way === 'button') {
        await user.click(dialog.getByRole('radio', { name: 'Create my own' }))
        await user.type(dialog.getByLabelText('Name of the guideline'), 'New Code')
      } else await user.selectOptions(dialog.getByLabelText('Guideline'), 'G3')
      await user.click(dialog.getByRole('button', { name: 'Next' }))
      const step = within(screen.getByRole('dialog', { name: 'Track a web address' }))
      await user.type(step.getByLabelText('Web address'), NEW_PDF)
      await user.click(step.getByRole('button', { name: 'Open address' }))
      expect(await step.findByRole('alert')).toHaveTextContent('It was not added')
      const upload = step.getByRole(way, { name: 'Upload the PDF instead' })
      if (way === 'link') expect(upload).toHaveAttribute('href', '/guidelines/G3/versions?upload=1')
      else {
        await user.click(upload)
        expect(within(screen.getByRole('dialog', { name: 'Upload the PDF' })).getByText('New Code')).toBeInTheDocument()
      }
      expect(api.trackNewGuideline).not.toHaveBeenCalled()
      expect(api.trackAddress).not.toHaveBeenCalled()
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

    describe('without a website', () => {
      const PDF = new File(['%PDF-1.4'], 'code.pdf', { type: 'application/pdf' })
      const skip = async () => {
        const { user, dialog } = await start()
        await user.click(dialog.getByRole('radio', { name: 'Create my own' }))
        await user.type(dialog.getByLabelText('Name of the guideline'), 'New Code')
        await user.click(dialog.getByRole('button', { name: 'Next' }))
        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Skip, and upload the PDF' }))
        return { user, form: within(screen.getByRole('dialog', { name: 'Upload the PDF' })) }
      }

      it('skips to the upload of a guideline in the library', async () => {
        const { user, dialog } = await start()
        await user.selectOptions(dialog.getByLabelText('Guideline'), 'G3')
        await user.click(dialog.getByRole('button', { name: 'Next' }))
        expect(within(screen.getByRole('dialog')).getByRole('link', { name: 'Skip, and upload the PDF' })).toHaveAttribute('href', '/guidelines/G3/versions?upload=1')
      })

      it('creates a guideline of my own from its PDF, once, and opens its versions', async () => {
        let answer = (_: Awaited<ReturnType<typeof trackingApi.createGuidelineFromPdf>>) => {}
        api.createGuidelineFromPdf.mockReturnValue(new Promise((resolve) => { answer = resolve }))
        const { user, form } = await skip()
        expect(form.getByText('New Code')).toBeInTheDocument()
        const create = form.getByRole('button', { name: 'Create guideline' })
        expect(create).toBeDisabled()
        await user.upload(form.getByLabelText(/PDF file/), PDF)
        await user.type(form.getByLabelText('Name of this version (optional)'), '2025 edition')
        await user.dblClick(create)
        expect(api.createGuidelineFromPdf).toHaveBeenCalledOnce()
        expect(api.createGuidelineFromPdf).toHaveBeenCalledWith('New Code', expect.objectContaining({ file: PDF, label: '2025 edition' }))
        await act(async () => answer({ guidelineId: 'G9', version: version(1), state: state() }))
        expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G9/versions')
        expect(reloadLibrary).toHaveBeenCalledOnce()
        expect(api.trackNewGuideline).not.toHaveBeenCalled()
      })

      it('keeps the form and its file when the server refuses', async () => {
        api.createGuidelineFromPdf.mockRejectedValue(new trackingApi.TrackingApiError(400, 'This file is not a PDF.'))
        const { user, form } = await skip()
        await user.upload(form.getByLabelText(/PDF file/), PDF)
        await user.click(form.getByRole('button', { name: 'Create guideline' }))
        expect(await form.findByRole('alert')).toHaveTextContent('This file is not a PDF.')
        expect(form.getByRole('button', { name: 'Create guideline' })).toBeEnabled()
        expect(reloadLibrary).not.toHaveBeenCalled()
      })

      it('sends no file of another kind, and none over the limit', async () => {
        const { form } = await skip()
        const user = userEvent.setup({ applyAccept: false })
        await user.upload(form.getByLabelText(/PDF file/), new File(['x'], 'code.docx'))
        expect(form.getByRole('alert')).toBeInTheDocument()
        const large = new File(['x'], 'large.pdf', { type: 'application/pdf' })
        Object.defineProperty(large, 'size', { value: 31 * 1024 * 1024 })
        await user.upload(form.getByLabelText(/PDF file/), large)
        expect(form.getByRole('alert')).toHaveTextContent('larger than 30 MB')
        expect(form.getByRole('button', { name: 'Create guideline' })).toBeDisabled()
      })

      it('makes nothing when cancelled', async () => {
        const { user, form } = await skip()
        await user.click(form.getByRole('button', { name: 'Cancel' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(api.createGuidelineFromPdf).not.toHaveBeenCalled()
      })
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

  describe('guidelines without a website', () => {
    const noWebsite = (id: string, over = {}) => overview(id, { tracked: false, url: null, frequency: null, nextCheckAt: null, lastStatus: null, lastDetail: null, lastCheckedAt: null, versionCount: 1, latestVersionNo: 1, ...over })
    const filter = (name: RegExp) => screen.findByRole('button', { name })

    it('are listed on their own, with an upload in place of a check', async () => {
      const user = open()
      await row('Children Code')
      expect(screen.queryByRole('listitem', { name: 'Risk Mitigation Code' })).not.toBeInTheDocument()
      expect(await filter(/^All/)).toHaveTextContent('All 2')
      await user.click(await filter(/^No website/))
      expect(await filter(/^No website/)).toHaveTextContent('No website 1')
      const own = within(await row('Risk Mitigation Code'))
      expect(own.getByText('Not checked automatically')).toBeInTheDocument()
      expect(own.getByText('Version 1')).toBeInTheDocument()
      expect(own.getByRole('link', { name: 'Upload new version of Risk Mitigation Code' })).toHaveAttribute('href', '/guidelines/G3/versions?upload=1')
      expect(own.queryByRole('button')).not.toBeInTheDocument()
      expect(screen.getAllByRole('listitem')).toHaveLength(1)
    })

    it('leave out a guideline with no saved version, and say so when none is left', async () => {
      api.fetchOverview.mockResolvedValue([overview('G1'), noWebsite('G3', { versionCount: 0, latestVersionNo: null })])
      const user = open()
      await row('Children Code')
      await user.click(await filter(/^No website/))
      expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
      expect(screen.getByText('Every guideline with a saved version has a website.')).toBeInTheDocument()
    })

    it('are there when no website is tracked, and a website can still be added', async () => {
      api.fetchOverview.mockResolvedValue([noWebsite('G3')])
      const user = open()
      expect(await screen.findByRole('button', { name: 'Add website' })).toBeInTheDocument()
      await user.click(await filter(/^No website/))
      expect(await row('Risk Mitigation Code')).toBeInTheDocument()
    })

    it('give a head auditor no upload', async () => {
      const user = open('head_auditor')
      await row('Children Code')
      await user.click(await filter(/^No website/))
      expect(within(await row('Risk Mitigation Code')).queryByRole('link', { name: /Upload/ })).not.toBeInTheDocument()
    })

    it('are left out when all websites are checked', async () => {
      api.checkNow.mockResolvedValue({ check: check(), state: state() })
      const user = open()
      await row('Children Code')
      await user.click(screen.getByRole('button', { name: 'Check all websites' }))
      await screen.findByRole('status')
      expect(api.checkNow.mock.calls.map(([id]) => id)).toEqual(['G1', 'G2'])
    })
  })

  it('has no bulk PDF upload: a PDF is uploaded on its own website\'s Versions page', async () => {
    open()
    await within(await row('Children Code')).findByText('New version')
    expect(screen.getByRole('button', { name: 'Check all websites' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upload PDFs' })).not.toBeInTheDocument()
  })

  it('lets a head auditor look, not change', async () => {
    open('head_auditor')
    expect(await within(await row('Children Code')).findByText('Every week')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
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

  describe('PDFs that wait for a decision', () => {
    beforeEach(() => {
      api.fetchOverview.mockResolvedValue([overview('G1'), overview('G2', { waitingPdfs: 3 })])
    })

    it.each(['admin', 'head_auditor'] as const)('are counted on their website, with the way to them (%s)', async (role) => {
      open(role)
      const link = await within(await row('Privacy Code')).findByRole('link', { name: '3 PDFs to look at' })
      expect(link).toHaveAttribute('href', '/guidelines/G2/versions')
      expect(await row('Children Code')).not.toHaveTextContent('to look at')
    })

    it('make the website one that needs a look', async () => {
      const user = open()
      await within(await row('Privacy Code')).findByText('3 PDFs to look at')
      await user.click(screen.getByRole('button', { name: /^Needs a look 1/ }))
      expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('aria-label'))).toEqual(['Privacy Code'])
    })
  })
})
