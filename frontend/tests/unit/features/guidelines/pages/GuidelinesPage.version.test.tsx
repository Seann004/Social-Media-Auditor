import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchOverview: vi.fn().mockResolvedValue([]),
}))

import GuidelinesPage from '../../../../../src/features/guidelines/pages/GuidelinesPage'
import { useStore } from '../../../../../src/store/useStore'

const guideline = (id: string, name: string, version: string) => ({ id, name, shortName: id, version, description: 'About', source: 'Regulator', categories: ['Age'], itemCount: 0, lastUpdated: '' })

function open() {
  useStore.setState({
    currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role: 'head_auditor', initials: 'U', color: '' }],
    guidelines: [guideline('G1', 'Children Code', '1.2 (Excel Import)'), guideline('G2', 'Safety Act', '1')],
    checklistItems: [], loading: false,
  } as never)
  render(<MemoryRouter initialEntries={['/guidelines']}><Routes><Route path="/guidelines" element={<GuidelinesPage />} /></Routes></MemoryRouter>)
}

describe('the version badge on the Guidelines page', () => {
  it('shows only the number, with how the checklist was made as its tooltip', () => {
    open()
    const badge = screen.getByText('v1.2')
    expect(badge).toHaveAttribute('title', 'Made from Excel Import')
    expect(screen.queryByText(/Excel Import/)).not.toBeInTheDocument()
  })

  it('has no tooltip when the version has no note', () => {
    open()
    expect(screen.getByText('v1')).not.toHaveAttribute('title')
  })
})
