import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchOverview: vi.fn().mockResolvedValue([]),
}))

import GuidelinesPage from '../../../../../src/features/guidelines/pages/GuidelinesPage'
import { useStore } from '../../../../../src/store/useStore'

const guideline = { id: 'G1', name: 'Children Code', shortName: 'G1', version: '1.0', description: 'About', source: 'Regulator', categories: ['Age'], itemCount: 3, lastUpdated: '' }
const item = (id: string, evidenceSource?: string) => ({ id, guidelineId: 'G1', category: 'Age', text: `Question ${id}?`, severity: 'major' as const, evidenceSource })

describe('where the evidence is, in the guideline library', () => {
  it('shows each item\'s chip in an opened category, and none for an item without one', async () => {
    useStore.setState({
      currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role: 'head_auditor', initials: 'U', color: '' }],
      guidelines: [guideline],
      checklistItems: [item('a', 'product'), item('b', 'documents'), item('c')],
      loading: false,
    } as never)
    render(
      <MemoryRouter initialEntries={['/guidelines']}>
        <Routes><Route path="/guidelines" element={<GuidelinesPage />} /></Routes>
      </MemoryRouter>,
    )
    const user = userEvent.setup()
    await user.click(screen.getByText('Children Code'))
    await user.click(await screen.findByRole('button', { name: /^1\. Age/ }))
    const row = (id: string) => screen.getByText(new RegExp(`Question ${id}\\?$`)).parentElement as HTMLElement
    expect(within(row('a')).getByText('On the product')).toBeInTheDocument()
    expect(within(row('b')).getByText('Needs company documents')).toBeInTheDocument()
    expect(within(row('c')).queryByText(/On the product|Needs company documents/)).toBeNull()
  })
})
