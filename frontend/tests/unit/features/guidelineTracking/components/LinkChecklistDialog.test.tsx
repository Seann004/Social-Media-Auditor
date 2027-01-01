import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchLinkCandidates: vi.fn(),
  linkGuideline: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import { TrackingApiError } from '../../../../../src/features/guidelineTracking/api'
import LinkChecklistDialog from '../../../../../src/features/guidelineTracking/components/LinkChecklistDialog'

const api = vi.mocked(trackingApi)
const onLinked = vi.fn()
const onClose = vi.fn()

const CHOICES = [
  { guidelineId: 'dark', guidelineName: 'Dark patterns', questionCount: 158, samePdfs: [1] },
  { guidelineId: 'other', guidelineName: 'Other code', questionCount: 40, samePdfs: [] },
]

function open() {
  const user = userEvent.setup()
  render(<LinkChecklistDialog guidelineId="edpd" guidelineName="EDPD" onLinked={onLinked} onClose={onClose} />)
  return user
}

beforeEach(() => {
  vi.clearAllMocks()
  api.fetchLinkCandidates.mockResolvedValue({ blocked: null, candidates: CHOICES })
  api.linkGuideline.mockResolvedValue({ guidelineId: 'dark' })
})

describe('LinkChecklistDialog', () => {
  it('lists the library checklists with their questions and shared PDFs, and explains what happens', async () => {
    open()
    const select = await screen.findByLabelText('Library checklist')
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
      'Choose a checklist',
      'Dark patterns · 158 questions · has the same PDF as Version 1',
      'Other code · 40 questions',
    ])
    expect(screen.getByRole('dialog')).toHaveTextContent(/PDF versions and website tracking move onto the chosen guideline/)
    expect(screen.getByRole('dialog')).toHaveTextContent(/EDPD is then deleted/)
  })

  it('keeps Link off until a checklist is chosen, then links and reports where everything is', async () => {
    const user = open()
    const button = await screen.findByRole('button', { name: 'Link' })
    expect(button).toBeDisabled()
    await user.selectOptions(screen.getByLabelText('Library checklist'), 'dark')
    await user.click(button)
    expect(api.linkGuideline).toHaveBeenCalledWith('edpd', 'dark')
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith('dark'))
  })

  it('shows why linking is refused instead of the list', async () => {
    api.fetchLinkCandidates.mockResolvedValue({ blocked: 'This guideline has a checklist version or an unsaved draft. Discard the draft first.', candidates: CHOICES })
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Discard the draft first.')
    expect(screen.queryByLabelText('Library checklist')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Link' })).toBeNull()
  })

  it('says so when no library checklist can be chosen', async () => {
    api.fetchLinkCandidates.mockResolvedValue({ blocked: null, candidates: [] })
    open()
    expect(await screen.findByText(/No library checklist can be linked/)).toBeInTheDocument()
  })

  it('shows a failure while linking and stays open', async () => {
    api.linkGuideline.mockRejectedValue(new TrackingApiError(409, 'The chosen guideline already tracks a web address.'))
    const user = open()
    await user.selectOptions(await screen.findByLabelText('Library checklist'), 'other')
    await user.click(screen.getByRole('button', { name: 'Link' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The chosen guideline already tracks a web address.')
    expect(onLinked).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes on Cancel', async () => {
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
  })
})
