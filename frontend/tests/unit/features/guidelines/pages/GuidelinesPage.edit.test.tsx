import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchOverview: vi.fn().mockResolvedValue([]),
}))

import GuidelinesPage from '../../../../../src/features/guidelines/pages/GuidelinesPage'
import { useStore } from '../../../../../src/store/useStore'

const guideline = { id: 'G1', name: 'Children Code', shortName: 'CC', version: '1.0', description: 'About', source: 'Regulator', categories: ['Age'], itemCount: 0, lastUpdated: '' }

function open(role: 'admin' | 'head_auditor') {
  useStore.setState({
    currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role, initials: 'U', color: '' }],
    guidelines: [guideline], checklistItems: [], loading: false,
  } as never)
  render(
    <MemoryRouter initialEntries={['/guidelines']}>
      <Routes>
        <Route path="/guidelines" element={<GuidelinesPage />} />
        <Route path="/guidelines/:id/checklist" element={<p>Checklist versions page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('editing a guideline\'s checklist from the Guidelines page', () => {
  it('gives an admin an Edit checklist link on each row that opens its Checklist versions page', async () => {
    open('admin')
    await userEvent.click(screen.getByRole('link', { name: 'Edit checklist of Children Code' }))
    expect(await screen.findByText('Checklist versions page')).toBeInTheDocument()
  })

  it('gives a head auditor no Edit checklist link', () => {
    open('head_auditor')
    expect(screen.queryByRole('link', { name: /Edit checklist/ })).not.toBeInTheDocument()
  })
})
