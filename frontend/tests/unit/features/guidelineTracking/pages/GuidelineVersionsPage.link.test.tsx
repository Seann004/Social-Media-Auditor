import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/components/PdfPane', () => ({ default: () => <div>pdf pane</div> }))
vi.mock('../../../../../src/features/guidelineTracking/pdfFile', () => ({ loadPdf: vi.fn().mockResolvedValue({ sizes: [], document: {}, close: () => {} }) }))
vi.mock('../../../../../src/features/guidelineTracking/versionExcel', () => ({ exportChecklistVersion: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchTracking: vi.fn(),
  fetchKnownSources: vi.fn(),
  fetchFoundPdfs: vi.fn(),
  fetchChecklistUpdate: vi.fn(),
  fetchChecklistVersions: vi.fn(),
  fetchLinkCandidates: vi.fn(),
  linkGuideline: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import GuidelineVersionsPage from '../../../../../src/features/guidelineTracking/pages/GuidelineVersionsPage'
import { useStore } from '../../../../../src/store/useStore'
import { EMPTY, state } from '../sample'

const api = vi.mocked(trackingApi)
const NAME = 'Link to a library checklist'

function Address() {
  return <p data-testid="address">{useLocation().pathname}</p>
}

function open({ role = 'admin', itemCount = 0 }: { role?: 'admin' | 'head_auditor'; itemCount?: number } = {}) {
  useStore.setState({
    isAuthenticated: true, authToken: 't', currentUserId: 'u1',
    users: [{ id: 'u1', name: 'Test User', role, initials: 'TU', color: '' }],
    guidelines: [
      { id: 'G1', name: 'EDPD', shortName: 'EDPD', version: '1.0', description: '', source: '', categories: [], itemCount, lastUpdated: '' },
      { id: 'G2', name: 'Dark patterns', shortName: 'DP', version: '1.0', description: '', source: '', categories: [], itemCount: 158, lastUpdated: '' },
    ],
  } as never)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/guidelines/G1/versions']}>
      <Address />
      <Routes>
        <Route path="/guidelines/:id/versions" element={<GuidelineVersionsPage />} />
      </Routes>
    </MemoryRouter>,
  )
  return user
}

beforeEach(() => {
  vi.clearAllMocks()
  api.fetchTracking.mockResolvedValue(state())
  api.fetchKnownSources.mockResolvedValue([])
  api.fetchFoundPdfs.mockResolvedValue({ foundPdfs: [] })
  api.fetchChecklistUpdate.mockResolvedValue({ update: null })
  api.fetchChecklistVersions.mockResolvedValue({ versions: [], draft: null, next: '1.0' })
  api.fetchLinkCandidates.mockResolvedValue({ blocked: null, candidates: [{ guidelineId: 'G2', guidelineName: 'Dark patterns', questionCount: 158, samePdfs: [1] }] })
  api.linkGuideline.mockResolvedValue({ guidelineId: 'G2' })
})

describe('linking a guideline without questions to a library checklist', () => {
  it('offers the link to admins on a tracked guideline without questions', async () => {
    open()
    expect(await screen.findByRole('button', { name: NAME })).toBeInTheDocument()
  })

  it('offers it on an untracked guideline too', async () => {
    api.fetchTracking.mockResolvedValue(EMPTY)
    open()
    expect(await screen.findByRole('button', { name: NAME })).toBeInTheDocument()
  })

  it('hides it from head auditors', async () => {
    open({ role: 'head_auditor' })
    await screen.findByRole('heading', { name: 'Version history' })
    expect(screen.queryByRole('button', { name: NAME })).toBeNull()
  })

  it('hides it on a guideline that has questions', async () => {
    open({ itemCount: 12 })
    await screen.findByRole('heading', { name: 'Version history' })
    expect(screen.queryByRole('button', { name: NAME })).toBeNull()
  })

  it('after linking, drops the old guideline from the library and opens the one that holds everything', async () => {
    const user = open()
    await user.click(await screen.findByRole('button', { name: NAME }))
    await user.selectOptions(await screen.findByLabelText('Library checklist'), 'G2')
    await user.click(screen.getByRole('button', { name: 'Link' }))
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G2/versions'))
    expect(useStore.getState().guidelines.map((g) => g.id)).toEqual(['G2'])
  })
})
