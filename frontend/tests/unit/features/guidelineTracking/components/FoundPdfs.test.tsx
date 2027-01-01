import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchFoundPdfs: vi.fn(),
  acceptFoundPdf: vi.fn(),
  dismissFoundPdf: vi.fn(),
  bringBackFoundPdf: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import FoundPdfs from '../../../../../src/features/guidelineTracking/components/FoundPdfs'
import { foundPdf, state, version } from '../sample'

const api = vi.mocked(trackingApi)
const likely = foundPdf('p1', { label: 'Code, version 3', flag: 'likely', share: 0.94 })
const older = foundPdf('p2', { label: 'Code, draft', flag: 'older', share: 0.7 })

function open(over: Partial<Parameters<typeof FoundPdfs>[0]> = {}) {
  const props = { guidelineId: 'G1', isAdmin: true, disabled: false, stamp: 'c1', onSaved: vi.fn(), onWorking: vi.fn(), ...over }
  const shown = render(<FoundPdfs {...props} />)
  return { ...props, again: (more: Partial<typeof props>) => shown.rerender(<FoundPdfs {...props} {...more} />), user: userEvent.setup() }
}

const row = (name: string) => screen.findByRole('listitem', { name })

beforeEach(() => {
  vi.resetAllMocks()
  api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [likely, older] })
})

describe('FoundPdfs', () => {
  it('shows what each PDF seems to be, the likely ones first', async () => {
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [
      foundPdf('a', { label: 'Broken', flag: null, share: null, readAt: null, problem: 'The website did not answer.', tries: 3 }),
      foundPdf('b', { label: 'Later', flag: null, share: null, readAt: null }),
      foundPdf('c', { label: 'Half', flag: 'unsure', share: 0.3 }),
      foundPdf('d', { label: 'Big', flag: 'part', share: 0.8 }),
      older, likely,
    ] })
    open()
    await row('Code, version 3')
    expect(screen.getByRole('heading', { name: 'New PDFs found (5)' })).toBeInTheDocument()
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['Code, version 3', 'Code, draft', 'Big', 'Half', 'Broken'])
    const flags = ['Likely a new version', 'Maybe an older edition', 'Part of a bigger file', 'Not sure', 'Could not be read']
    rows.forEach((r, i) => expect(r).toHaveTextContent(flags[i]))
    expect(rows[0]).toHaveTextContent('94% shared')
    expect(rows[4]).toHaveTextContent('The website did not answer.')
    expect(within(rows[0]).getByRole('link', { name: /Code, version 3/ })).toHaveAttribute('href', likely.url)
  })

  it('never folds away the changed file at the tracked address, also when it became a different document', async () => {
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [foundPdf('x', { label: 'Letter', flag: 'different', share: 0.02 }), foundPdf('t', { label: 'The code', flag: 'different', share: 0.03, isFollowed: true })] })
    open()
    expect(await row('The code')).toHaveTextContent('Different document')
    expect(screen.getByRole('heading', { name: 'New PDFs found (1)' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Letter' })).not.toBeInTheDocument()
  })

  it('shows nothing on a server that has no list yet', async () => {
    api.fetchFoundPdfs.mockRejectedValue(new trackingApi.TrackingApiError(404, 'That was not found.'))
    open()
    await waitFor(() => expect(api.fetchFoundPdfs).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('says when a PDF may be a rewritten version, with the same choices', async () => {
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [
      foundPdf('r', { label: 'Code, version 4', flag: 'unsure', share: 0.06, backShare: 0.05 }), foundPdf('h', { label: 'Half', flag: 'unsure', share: 0.3, backShare: 0.3 }),
      foundPdf('q', { label: 'Code, version 5', flag: 'unsure', share: 0.05, backShare: 0.4 }), foundPdf('b', { label: 'Short code', flag: 'unsure', share: 0.1, backShare: 0.6 }),
    ] })
    open()
    const rewritten = await row('Code, version 4')
    expect(rewritten).toHaveTextContent('Maybe a rewritten version')
    expect(rewritten).toHaveTextContent('6% shared')
    expect(await row('Code, version 5')).toHaveTextContent('Maybe a rewritten version')
    for (const name of ['Half', 'Short code']) expect(await row(name)).toHaveTextContent('Not sure')
    const choices = (of: HTMLElement) => within(of).getAllByRole('button').map((b) => b.textContent)
    expect(choices(rewritten)).toEqual(choices(await row('Half')))
  })

  it('shows only what may be this guideline', async () => {
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [
      likely, foundPdf('x', { label: 'A letter', flag: 'different', share: 0.02 }),
      foundPdf('s', { label: 'Old news', status: 'seen_before', flag: null, share: null, readAt: null }), foundPdf('z', { label: 'Turned down', status: 'dismissed' }),
      foundPdf('u', { label: 'Saved', status: 'used' }),
    ] })
    open({ isAdmin: false })
    await row('Code, version 3')
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByText(/letter|different|Old news|seen before|Turned down|not this document|Saved/)).not.toBeInTheDocument()
  })

  it('shows nothing when only other documents and decided ones are left', async () => {
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [foundPdf('x', { flag: 'different' }), foundPdf('s', { status: 'seen_before' }), foundPdf('z', { status: 'dismissed' })] })
    open()
    await waitFor(() => expect(api.fetchFoundPdfs).toHaveBeenCalled())
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('lets the PDF of a version be brought back that is deleted while the page is open', async () => {
    const saved = foundPdf('u', { label: 'Code, draft', status: 'used' })
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [likely, saved] })
    const { user, again } = open()
    await row('Code, version 3')
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [likely, { ...saved, status: 'dismissed' }] })
    again({ stamp: 'c1, one version less' })
    await user.click(await screen.findByRole('button', { name: '1 not this document' }))
    expect(within(await row('Code, draft')).getByRole('button', { name: 'Bring back' })).toBeInTheDocument()
  })

  it('lets the tracked file itself be brought back after it was turned down', async () => {
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [foundPdf('t', { label: 'The code', status: 'dismissed', isFollowed: true })] })
    const { user } = open()
    await user.click(await screen.findByRole('button', { name: '1 not this document' }))
    expect(within(await row('The code')).getByRole('button', { name: 'Bring back' })).toBeInTheDocument()
  })

  it.each([
    ['Use as new version', 'newest', 'p1', 'Code, version 3'],
    ['Save as earlier version', 'oldest', 'p2', 'Code, draft'],
  ] as const)('%s saves it and hands over the new history', async (button, as, id, name) => {
    const after = state({ versions: [version(3), version(2), version(1)] })
    api.acceptFoundPdf.mockResolvedValue({ foundPdfs: [], state: after })
    const { user, onSaved } = open()
    await user.click(within(await row(name)).getByRole('button', { name: button }))
    expect(api.acceptFoundPdf).toHaveBeenCalledWith('G1', id, as)
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(after, `${name} is saved as ${as === 'newest' ? 'the newest version' : 'version 1'}.`))
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
  })

  it('says that it is working, and lets nothing else start meanwhile', async () => {
    api.acceptFoundPdf.mockReturnValue(new Promise(() => {}))
    const { user, onWorking } = open()
    await user.click(within(await row('Code, version 3')).getByRole('button', { name: 'Use as new version' }))
    expect(screen.getByRole('status')).toHaveTextContent(/Downloading the document/)
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled()
    expect(onWorking).toHaveBeenLastCalledWith(true)
  })

  it('hides one that is not this document, and brings it back while the page is open', async () => {
    const turnedDown = { ...older, status: 'dismissed' as const }
    api.dismissFoundPdf.mockResolvedValue({ foundPdfs: [likely, turnedDown] })
    api.bringBackFoundPdf.mockResolvedValue({ foundPdfs: [likely, older] })
    const { user } = open()
    await user.click(within(await row('Code, draft')).getByRole('button', { name: 'Not this document' }))
    expect(api.dismissFoundPdf).toHaveBeenCalledWith('G1', 'p2')
    await user.click(await screen.findByRole('button', { name: '1 not this document' }))
    await user.click(within(await row('Code, draft')).getByRole('button', { name: 'Bring back' }))
    expect(api.bringBackFoundPdf).toHaveBeenCalledWith('G1', 'p2')
    expect(await screen.findByRole('heading', { name: 'New PDFs found (2)' })).toBeInTheDocument()
  })

  it('says why a decision failed, and keeps the PDF', async () => {
    api.acceptFoundPdf.mockRejectedValue(new trackingApi.TrackingApiError(422, 'The website did not answer.'))
    const { user } = open()
    await user.click(within(await row('Code, version 3')).getByRole('button', { name: 'Use as new version' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The website did not answer.')
    expect(await row('Code, version 3')).toBeInTheDocument()
  })

  it('shows nothing when nothing was found', async () => {
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [foundPdf('u', { status: 'used' })] })
    open()
    await waitFor(() => expect(api.fetchFoundPdfs).toHaveBeenCalled())
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('looks again after another check', async () => {
    const { again } = open()
    await row('Code, version 3')
    api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [older] })
    again({ stamp: 'c2' })
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Code, version 3' })).not.toBeInTheDocument())
  })

  it('says so when the list does not load, and tries again', async () => {
    api.fetchFoundPdfs.mockRejectedValueOnce(new Error('Could not reach the server.'))
    const { user } = open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await row('Code, version 3')).toBeInTheDocument()
  })

  it('lets a head auditor look, not decide', async () => {
    open({ isAdmin: false })
    expect(await row('Code, version 3')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
