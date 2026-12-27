import { render, screen, waitFor } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/lib/db', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/lib/db')>()),
  createProject: vi.fn(),
  syncProjectMembers: vi.fn(),
  syncProjectGuidelines: vi.fn(),
  fetchUserProjects: vi.fn(),
}))
vi.mock('../../../../../src/features/evidence/api', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/features/evidence/api')>()),
  getNewProjectOffer: vi.fn(),
  startAudit: vi.fn(),
}))

// The store first: lib/db imports the store, so loading the store first gives it the mocked lib/db.
import { useStore } from '../../../../../src/store/useStore'
import * as db from '../../../../../src/lib/db'
import * as api from '../../../../../src/features/evidence/api'
import { EvidenceApiError } from '../../../../../src/features/evidence/api'
import AuditNotStarted from '../../../../../src/features/evidence/components/AuditNotStarted'
import { makeAudit, makeAuditOffer } from '../../../../../src/features/evidence/testFixtures'
import CreateProjectPage from '../../../../../src/features/projects/pages/CreateProjectPage'

const offerFor = vi.mocked(api.getNewProjectOffer)
const startAudit = vi.mocked(api.startAudit)
const guideline = (id: string, name: string, itemCount: number) => ({ id, name, shortName: id, version: '1', description: '', source: '', categories: [], itemCount, lastUpdated: '' })
const BOX = 'Audit it automatically'
let user: UserEvent

function mount() {
  render(
    <MemoryRouter initialEntries={['/projects/new']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/projects/new" element={<CreateProjectPage />} />
        <Route path="/projects/:id" element={<><p>Audit page</p><AuditNotStarted hasRun={false} /></>} />
      </Routes>
    </MemoryRouter>,
  )
}
const pick = (name: RegExp) => user.click(screen.getByRole('button', { name }))
const create = () => pick(/Create Audit Project/)

beforeEach(() => {
  user = userEvent.setup({ delay: null })
  vi.mocked(db.createProject).mockReset().mockResolvedValue('new-id')
  vi.mocked(db.syncProjectMembers).mockReset().mockResolvedValue(undefined)
  vi.mocked(db.syncProjectGuidelines).mockReset().mockResolvedValue(undefined)
  vi.mocked(db.fetchUserProjects).mockReset().mockResolvedValue([])
  startAudit.mockReset().mockResolvedValue({ run: makeAudit() })
  // Only Instagram is connected.
  offerFor.mockReset().mockImplementation(async (platform, items) =>
    platform === 'Instagram' && items > 0
      ? makeAuditOffer({ items, from: 'Instagram audit', estimate: items > 10 ? { low: 5, high: 13 } : { low: 0, high: 2 } })
      : makeAuditOffer({ items, ready: false, reason: 'Connect a test account first.' }))
  useStore.setState({
    currentUserId: 'h1', authToken: 't', projects: [], loading: false,
    users: [{ id: 'h1', name: 'Hana Head', role: 'head_auditor', initials: 'HH', color: '' }],
    guidelines: [guideline('G1', 'EDPB Guidelines', 10), guideline('G2', 'UK Children Code', 50)],
  } as never)
})

async function fill(platform: RegExp) {
  mount()
  await user.type(screen.getByLabelText(/Project Name/i), 'My audit')
  await pick(platform)
  await pick(/EDPB Guidelines/)
}

describe('auditing a new project automatically', () => {
  it('is offered unticked, with where the app is connected and the price, once the app is connected', async () => {
    await fill(/^Instagram/)
    const box = await screen.findByRole('checkbox', { name: BOX })
    expect(box).not.toBeChecked()
    expect(screen.getByText('Instagram is connected (from "Instagram audit"). Up to $2, stops at $15.')).toBeInTheDocument()
  })

  it('is not offered for an app that is not connected, nor when nobody can tell', async () => {
    await fill(/^TikTok/)
    await waitFor(() => expect(offerFor).toHaveBeenCalledWith('TikTok', 10))
    expect(screen.queryByRole('checkbox', { name: BOX })).toBeNull()
    offerFor.mockRejectedValue(new EvidenceApiError(503, 'Not set up.'))
    await pick(/^Instagram/)
    await waitFor(() => expect(offerFor).toHaveBeenCalledWith('Instagram', 10))
    expect(screen.queryByRole('checkbox', { name: BOX })).toBeNull()
    expect(screen.queryByText('Not set up.')).toBeNull()
  })

  it('starts the audit once the project exists', async () => {
    await fill(/^Instagram/)
    await user.click(await screen.findByRole('checkbox', { name: BOX }))
    await create()
    expect(await screen.findByText('Audit page')).toBeInTheDocument()
    expect(startAudit).toHaveBeenCalledTimes(1)
    expect(startAudit).toHaveBeenCalledWith('new-id', 'all')
    expect(vi.mocked(db.syncProjectGuidelines).mock.invocationCallOrder[0]).toBeLessThan(startAudit.mock.invocationCallOrder[0])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it("shows a refusal on the project's page, not as a failed creation", async () => {
    startAudit.mockRejectedValue(new EvidenceApiError(409, 'Another project is using these accounts.'))
    await fill(/^Instagram/)
    await user.click(await screen.findByRole('checkbox', { name: BOX }))
    await create()
    expect(await screen.findByText('Audit page')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent("The project was created, but its audit didn't start. Another project is using these accounts.")
  })

  it('starts nothing when it is not ticked', async () => {
    await fill(/^Instagram/)
    await screen.findByRole('checkbox', { name: BOX })
    await create()
    expect(await screen.findByText('Audit page')).toBeInTheDocument()
    expect(startAudit).not.toHaveBeenCalled()
  })

  it('starts nothing when the project could not be created', async () => {
    vi.mocked(db.createProject).mockRejectedValue(new Error('no'))
    await fill(/^Instagram/)
    await user.click(await screen.findByRole('checkbox', { name: BOX }))
    await create()
    expect(await screen.findByText(/Couldn't create this audit project/)).toBeInTheDocument()
    expect(startAudit).not.toHaveBeenCalled()
  })

  it('follows a change of the checklists, and keeps the tick', async () => {
    await fill(/^Instagram/)
    await user.click(await screen.findByRole('checkbox', { name: BOX }))
    await pick(/UK Children Code/)
    expect(await screen.findByText('Instagram is connected (from "Instagram audit"). About $5–13, stops at $15.')).toBeInTheDocument()
    expect(offerFor).toHaveBeenLastCalledWith('Instagram', 60)
    expect(screen.getByRole('checkbox', { name: BOX })).toBeChecked()
  })

  it('starts nothing when the box is gone by then, because its price could not be found out again', async () => {
    await fill(/^Instagram/)
    await user.click(await screen.findByRole('checkbox', { name: BOX }))
    offerFor.mockRejectedValue(new EvidenceApiError(500, 'no'))
    await pick(/UK Children Code/)
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: BOX })).toBeNull())
    await create()
    expect(await screen.findByText('Audit page')).toBeInTheDocument()
    expect(startAudit).not.toHaveBeenCalled()
  })

  it('is gone at once with another platform, before the server has answered for that one', async () => {
    await fill(/^Instagram/)
    await screen.findByRole('checkbox', { name: BOX })
    offerFor.mockReturnValue(new Promise(() => {}))
    await pick(/^TikTok/)
    expect(screen.queryByRole('checkbox', { name: BOX })).toBeNull()
  })

  it('forgets the tick with the platform it was made for', async () => {
    await fill(/^Instagram/)
    await user.click(await screen.findByRole('checkbox', { name: BOX }))
    await pick(/^TikTok/)
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: BOX })).toBeNull())
    await pick(/^Instagram/)
    expect(await screen.findByRole('checkbox', { name: BOX })).not.toBeChecked()
    await create()
    expect(await screen.findByText('Audit page')).toBeInTheDocument()
    expect(startAudit).not.toHaveBeenCalled()
  })
})

describe('AuditNotStarted', () => {
  it('is gone once a run exists, and is on the audit page', async () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/projects/p1', state: { auditNotStarted: 'Busy.' } }]}>
        <AuditNotStarted hasRun />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
