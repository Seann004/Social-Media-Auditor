import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchOverview: vi.fn(),
}))

import { fetchOverview } from '../../../../../src/features/guidelineTracking/api'
import GuidelinesPage from '../../../../../src/features/guidelines/pages/GuidelinesPage'
import { useStore } from '../../../../../src/store/useStore'

const overview = vi.mocked(fetchOverview)
const guideline = (id: string, name: string) => ({ id, name, shortName: id, version: '1.0', description: 'About', source: 'Regulator', categories: [], itemCount: 0, lastUpdated: '' })
const tracked = { versionCount: 2, latestVersionNo: 2, latestLabel: null, tracked: true, url: null, frequency: null, nextCheckAt: null, lastStatus: 'unchanged' as const, lastDetail: null, lastCheckedAt: null, unreviewed: false, waitingPdfs: 0 }

function Address() {
  const { pathname, state } = useLocation()
  return <p data-testid="address">{pathname}{state ? JSON.stringify(state) : ''}</p>
}

function open(role: 'admin' | 'head_auditor', state?: unknown) {
  useStore.setState({
    currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role, initials: 'U', color: '' }],
    guidelines: [guideline('G1', 'Children Code'), guideline('G2', 'Safety Act')], checklistItems: [], loading: false,
  } as never)
  render(
    <MemoryRouter initialEntries={[{ pathname: '/guidelines', state }]}>
      <Address />
      <Routes><Route path="/guidelines" element={<GuidelinesPage />} /><Route path="*" element={null} /></Routes>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  overview.mockReset()
})

describe('version history from the Guidelines page', () => {
  it.each(['admin', 'head_auditor'] as const)('opens a guideline’s versions (%s)', async (role) => {
    overview.mockResolvedValue([])
    const user = open(role)
    await user.click(screen.getByRole('link', { name: 'Versions of Children Code' }))
    expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/versions')
  })

  it('marks the guidelines whose website has a new version', async () => {
    overview.mockResolvedValue([{ guidelineId: 'G1', ...tracked, unreviewed: true }, { guidelineId: 'G2', ...tracked }])
    open('admin')
    expect(await screen.findByRole('link', { name: 'Versions of Children Code: New version' })).toHaveTextContent('New version')
    expect(within(screen.getByRole('link', { name: 'Versions of Safety Act' })).queryByText('New version')).not.toBeInTheDocument()
    expect(within(screen.getByRole('link', { name: 'Versions of Safety Act' })).getByText('2')).toBeInTheDocument()
  })

  it('says nothing about the old waiting suggestions, which an older server still counts', async () => {
    overview.mockResolvedValue([{ guidelineId: 'G1', ...tracked, pendingUpdates: 3 } as never])
    open('admin')
    expect(await within(await screen.findByRole('link', { name: 'Versions of Children Code' })).findByText('2')).toBeInTheDocument()
    expect(screen.queryByText(/updates/)).not.toBeInTheDocument()
  })

  it('opens the list of all websites (admin)', async () => {
    overview.mockResolvedValue([])
    const user = open('admin')
    await user.click(screen.getByRole('link', { name: 'Websites' }))
    expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/websites')
  })

  it('shows no Websites button to a head auditor', async () => {
    overview.mockResolvedValue([])
    open('head_auditor')
    expect(await screen.findByRole('heading', { name: 'Guidelines' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Websites' })).toBeNull()
  })

  it('still lists the guidelines when tracking does not answer', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    overview.mockRejectedValue(new Error('down'))
    open('admin')
    await waitFor(() => expect(quiet).toHaveBeenCalledWith(expect.stringContaining('version badges'), expect.anything()))
    expect(screen.getByRole('link', { name: 'Versions of Children Code' })).toBeInTheDocument()
    quiet.mockRestore()
  })

  it('passes on what the generator could not do', () => {
    overview.mockResolvedValue([])
    open('admin', { notice: 'The checklist is saved, but its PDF is not.' })
    expect(screen.getByRole('alert')).toHaveTextContent('The checklist is saved, but its PDF is not.')
  })
})
