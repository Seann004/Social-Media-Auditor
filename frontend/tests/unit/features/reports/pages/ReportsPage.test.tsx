import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/lib/db', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/lib/db')>()),
  fetchAuditReports: vi.fn(),
  fetchComplianceScores: vi.fn(),
  fetchAuditResults: vi.fn(),
  fetchProjectChecklistItems: vi.fn(),
  fetchResolutions: vi.fn(),
}))
vi.mock('../../../../../src/features/evidence/api', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/features/evidence/api')>()),
  getSuggestions: vi.fn(),
}))

// The store first: lib/db imports the store, so loading the store first gives it the mocked lib/db.
import { useStore } from '../../../../../src/store/useStore'
import * as db from '../../../../../src/lib/db'
import * as api from '../../../../../src/features/evidence/api'
import { makeDecision, makeRun } from '../../../../../src/features/evidence/testFixtures'
import ReportsPage from '../../../../../src/features/reports/pages/ReportsPage'

const getSuggestions = vi.mocked(api.getSuggestions)
const REPORT = {
  projectId: 'p1', projectTitle: 'Proj', smPlatform: 'TikTok', projectStatus: 'in_progress', submissionStatus: 'pending_review',
  submissionRemarks: null, headAuditorId: 'u1', headAuditorName: 'H', timeCreated: '2026-01-01', updatedAt: '2026-01-01', dueDate: null,
  scorePercentage: 50, guidelineIds: ['g1'],
}
const result = (itemId: string, result: string) => ({
  resultId: `r-${itemId}`, projectId: 'p1', itemId, userId: 'u1', guidelineId: 'g1', result, notes: null, findings: null, evidenceImages: null, timeSubmitted: '2026',
})
const item = (itemId: string, itemName: string) => ({ itemId, guidelineId: 'g1', category: 'Cat', itemDescription: itemName, itemName })
const reply = (decisions: unknown[]) => ({ run: makeRun(), suggestions: [], decisions }) as never

function setup(role = 'head_auditor') {
  useStore.setState({ currentUserId: 'u1', authToken: 't', users: [{ id: 'u1', name: 'A', email: 'a@x', role }], guidelines: [] } as never)
}
/** The on-screen pane; the print view is always in the DOM, so it cannot show what the screen shows. */
const screenPane = (container: HTMLElement) => within(container.querySelector('.print\\:hidden') as HTMLElement)
async function openReport() {
  const { container } = render(<MemoryRouter><ReportsPage /></MemoryRouter>)
  await userEvent.click(await screen.findByRole('button', { name: /Proj/ }))
  await screen.findAllByText('Needs a policy')
  return container
}

beforeEach(() => {
  vi.mocked(db.fetchAuditReports).mockReset().mockResolvedValue([REPORT] as never)
  vi.mocked(db.fetchComplianceScores).mockReset().mockResolvedValue([])
  vi.mocked(db.fetchAuditResults).mockReset().mockResolvedValue([result('i1', 'non_compliant'), result('i2', 'partially')] as never)
  vi.mocked(db.fetchProjectChecklistItems).mockReset().mockResolvedValue([item('i1', 'Needs a policy'), item('i2', 'Needs a contact')] as never)
  vi.mocked(db.fetchResolutions).mockReset().mockResolvedValue([])
  getSuggestions.mockReset()
  setup()
})

describe('ReportsPage', () => {
  it('lists the failing items without saying whether the AI or a person answered, on screen and in print', async () => {
    vi.mocked(db.fetchAuditResults).mockResolvedValue([{ ...result('i1', 'non_compliant'), filledByAi: true }, result('i2', 'partially')] as never)
    getSuggestions.mockResolvedValue(reply([makeDecision({ itemId: 'i2', suggestedResult: 'yes', finalResult: 'partially' })]))
    await openReport()
    await act(async () => { await new Promise((r) => setTimeout(r, 10)) })
    expect(screen.getAllByText('Needs a contact')).toHaveLength(2)
    expect(screen.queryByText(/Manual|AI suggested|Filled in by AI/)).toBeNull()
  })

  it('leaves out answers to items that are turned off', async () => {
    // The server lists only the items that are on.
    vi.mocked(db.fetchAuditResults).mockResolvedValue([result('i1', 'non_compliant'), result('off1', 'non_compliant'), result('off2', 'compliant'), result('off3', 'not_applicable')] as never)
    const container = await openReport()
    expect(screenPane(container).getByText('Failing (1)')).toBeInTheDocument()
    expect(screenPane(container).getByText('Not Applicable (0)')).toBeInTheDocument()
    expect(screen.queryByText('Checklist item')).toBeNull()
  })

  it('does not load reports of an admin', async () => {
    setup('admin')
    render(<MemoryRouter><ReportsPage /></MemoryRouter>)
    expect(screen.getByText('Access Restricted')).toBeInTheDocument()
  })

  it('takes an item off the failing list once the head auditor settled it as compliant', async () => {
    vi.mocked(db.fetchResolutions).mockResolvedValue([
      { itemId: 'i2', resolvedBy: 'u1', resolvedStatus: 'compliant', notes: null, resolvedAt: '2026-01-02' },
    ])
    const container = await openReport()
    expect(screenPane(container).queryByText('Needs a contact')).toBeNull()
  })
})

describe('ReportsPage of a divided project', () => {
  const failing = async () => {
    getSuggestions.mockResolvedValue(reply([]))
    const { container } = render(<MemoryRouter><ReportsPage /></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: /Proj/ }))
    await screen.findAllByText('Needs a contact')
    return screenPane(container)
  }

  it('leaves out answers that do not count', async () => {
    vi.mocked(db.fetchAuditResults).mockResolvedValue([{ ...result('i1', 'non_compliant'), counts: false }, result('i2', 'partially')] as never)
    expect((await failing()).queryByText('Needs a policy')).toBeNull()
  })

  it('does not use a final answer that needs another look', async () => {
    vi.mocked(db.fetchAuditResults).mockResolvedValue([result('i1', 'non_compliant'), result('i2', 'partially')] as never)
    vi.mocked(db.fetchResolutions).mockResolvedValue([{ itemId: 'i1', resolvedStatus: 'compliant', notes: '', lookAgain: true }] as never)
    expect((await failing()).getByText('Needs a policy')).toBeInTheDocument()
  })

  it("says that a score is only the auditor's own part", async () => {
    vi.mocked(db.fetchAuditReports).mockResolvedValue([{ ...REPORT, ownPart: true }] as never)
    await failing()
    expect(screen.getByText('Your part')).toBeInTheDocument()
    expect(screen.getByText('Score of your part')).toBeInTheDocument()
  })
})
