import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import ChecklistCard from '../../../../../src/features/guidelineTracking/components/ChecklistCard'
import type { ChecklistVersionList } from '../../../../../src/features/guidelineTracking/types'

const version = { id: 'v12', number: '1.2', createdAt: '2026-12-20T10:00:00Z', createdBy: null, basedOn: null, restoredFrom: null, itemCount: 4, changes: null }

const show = (isAdmin: boolean, list: ChecklistVersionList | null) => render(<MemoryRouter><ChecklistCard guidelineId="G1" list={list} isAdmin={isAdmin} /></MemoryRouter>)

describe('ChecklistCard', () => {
  it('shows the current checklist version, with no link to the editor for a reader', async () => {
    show(false, { versions: [version], draft: { changes: { added: 1, edited: 0, removed: 0 }, updatedAt: '', madeFrom: 1 }, next: '1.3' })
    const card = await screen.findByRole('region', { name: 'Checklist' })
    expect(within(card).getByText(/Checklist v1\.2/)).toBeInTheDocument()
    expect(within(card).getByText(/4 questions/)).toBeInTheDocument()
    expect(within(card).queryByRole('link')).not.toBeInTheDocument()
    expect(within(card).queryByText(/Unsaved changes/)).not.toBeInTheDocument()
  })

  it('tells admins about unsaved changes and links them to the editor', async () => {
    show(true, { versions: [version], draft: { changes: { added: 1, edited: 2, removed: 0 }, updatedAt: '', madeFrom: 1 }, next: '1.3' })
    expect(await screen.findByText('Unsaved changes: 1 added, 2 edited')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit checklist' })).toHaveAttribute('href', '/guidelines/G1/checklist')
  })

  it.each([['there is none', { versions: [], draft: null, next: '1.0' }], ['it is not read yet', null]])('is left out when %s', (_, list) => {
    const { container } = show(true, list)
    expect(container).toBeEmptyDOMElement()
  })
})
