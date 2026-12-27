import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchChecklistVersions: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import ChecklistCard from '../../../../../src/features/guidelineTracking/components/ChecklistCard'

const api = vi.mocked(trackingApi)
const version = { id: 'v12', number: '1.2', createdAt: '2026-12-20T10:00:00Z', createdBy: null, basedOn: null, restoredFrom: null, itemCount: 4, changes: null }

const show = (isAdmin: boolean) => render(<MemoryRouter><ChecklistCard guidelineId="G1" isAdmin={isAdmin} /></MemoryRouter>)

beforeEach(() => vi.clearAllMocks())

describe('ChecklistCard', () => {
  it('shows the current checklist version, with no link to the editor for a reader', async () => {
    api.fetchChecklistVersions.mockResolvedValue({ versions: [version], draft: { changes: { added: 1, edited: 0, removed: 0 }, updatedAt: '', madeFrom: 1 }, next: '1.3' })
    show(false)
    const card = await screen.findByRole('region', { name: 'Checklist' })
    expect(within(card).getByText(/Checklist v1\.2/)).toBeInTheDocument()
    expect(within(card).getByText(/4 questions/)).toBeInTheDocument()
    expect(within(card).queryByRole('link')).not.toBeInTheDocument()
    expect(within(card).queryByText(/Unsaved changes/)).not.toBeInTheDocument()
  })

  it('tells admins about unsaved changes and links them to the editor', async () => {
    api.fetchChecklistVersions.mockResolvedValue({ versions: [version], draft: { changes: { added: 1, edited: 2, removed: 0 }, updatedAt: '', madeFrom: 1 }, next: '1.3' })
    show(true)
    expect(await screen.findByText('Unsaved changes: 1 added, 2 edited')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit checklist' })).toHaveAttribute('href', '/guidelines/G1/checklist')
  })

  it('is left out when the guideline has no checklist versions, or they cannot be read', async () => {
    api.fetchChecklistVersions.mockResolvedValueOnce({ versions: [], draft: null, next: '1.0' })
    const { unmount } = show(true)
    await vi.waitFor(() => expect(api.fetchChecklistVersions).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: 'Checklist' })).not.toBeInTheDocument()
    unmount()
    api.fetchChecklistVersions.mockRejectedValueOnce(new Error('down'))
    show(true)
    await vi.waitFor(() => expect(api.fetchChecklistVersions).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('region', { name: 'Checklist' })).not.toBeInTheDocument()
  })
})
