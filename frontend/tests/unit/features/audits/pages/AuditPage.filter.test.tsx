import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const ITEMS = [
  { id: 'i1', guidelineId: 'g1', category: 'Alpha', text: 'Item one', severity: 'major', itemCode: 'C1', answerOptions: 'Yes/No/Partially/Not Determinable' },
  { id: 'i2', guidelineId: 'g1', category: 'Alpha', text: 'Item two', severity: 'major', itemCode: 'C2' },
  { id: 'i3', guidelineId: 'g1', category: 'Beta', text: 'Item three', severity: 'major', itemCode: 'C3', answerOptions: 'Yes | Partially | No', evidenceSource: 'documents' },
]
vi.mock('../../../../../src/hooks/useProjectData', () => ({
  useProjectData: () => ({ checklistItems: ITEMS, loading: false, error: null, reload: vi.fn(), evidenceMap: {}, responses: {} }),
}))
vi.mock('../../../../../src/lib/db', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/lib/db')>()),
  fetchProjectComplianceSummary: vi.fn(),
  activateProject: vi.fn(),
  upsertAuditResult: vi.fn(),
  saveAuditFindings: vi.fn(),
  saveEvidenceImages: vi.fn(),
  fetchEvidenceForItems: vi.fn(async () => []),
  fetchAnswerSuggestions: vi.fn(async () => []),
  fetchSimilarItems: vi.fn(async () => []),
  fillInSameRequirementItems: vi.fn(async () => []),
  fetchProjectReliability: vi.fn(async () => ({ kappa: null, sharedItems: 0, raterPair: null })),
}))
const sentBack = vi.hoisted(() => ({ rows: [] as unknown[] }))
vi.mock('../../../../../src/features/sendBack/api', () => ({ fetchSendBacks: vi.fn(async () => sentBack.rows), sendQuestionsBack: vi.fn() }))
vi.mock('../../../../../src/features/evidence/api', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/features/evidence/api')>()),
  postDecision: vi.fn(),
  getLatestRun: vi.fn(),
  getSuggestions: vi.fn(),
  getSources: vi.fn(),
}))

// The store first: lib/db imports the store, so loading the store first gives it the mocked lib/db.
import { useStore } from '../../../../../src/store/useStore'
import * as db from '../../../../../src/lib/db'
import * as api from '../../../../../src/features/evidence/api'
import { makeDecision, makeRun, makeSuggestion } from '../../../../../src/features/evidence/testFixtures'
import AuditPage from '../../../../../src/features/audits/pages/AuditPage'

const sugg = vi.mocked(api.getSuggestions)
const FLAG = { type: 'missing_evidence', reason: 'No page mentions it' } as const

function setup(opts: { role?: string; responses?: Record<string, unknown> } = {}) {
  useStore.setState({
    currentUserId: 'u1', authToken: 't', isAuthenticated: true, loading: false,
    users: [{ id: 'u1', name: 'A', email: 'a@x', role: opts.role ?? 'auditor' }],
    projects: [{ id: 'p1', name: 'P', platform: 'X', description: '', status: 'in_progress', submissionStatus: 'not_submitted', guidelineIds: ['g1'], auditorIds: ['u1'], createdAt: '2026-01-01', dueDate: '2026-12-01', createdBy: 'u1' }],
    guidelines: [{ id: 'g1', name: 'G', shortName: 'G', version: '1', description: '', source: '', categories: ['Alpha', 'Beta'], itemCount: 3, lastUpdated: '' }],
    checklistItems: ITEMS,
    responses: opts.responses ?? {},
    // The page reads each auditor's own row from allResponses; these tests have one auditor.
    allResponses: Object.fromEntries(Object.entries(opts.responses ?? {}).map(([k, v]) => [k, [v]])),
    resolutions: {},
    projectItemCounts: {},
    complianceMap: {},
  } as never)
}
const resp = (itemId: string, status: string) => ({ id: 'r', projectId: 'p1', checklistItemId: itemId, status, notes: '', auditorId: 'u1', updatedAt: '2026' })
const reply = (suggestions: unknown[], decisions: unknown[] = []) => ({ run: makeRun(), suggestions, decisions }) as never
const FLAGGED_I1 = makeSuggestion({ id: 's1', itemId: 'i1', flags: [FLAG] })
const PLAIN_I2 = makeSuggestion({ id: 's2', itemId: 'i2', flags: [] })
const FLAGGED_I3 = makeSuggestion({ id: 's3', itemId: 'i3', flags: [FLAG] })
const mount = () => render(<MemoryRouter initialEntries={['/audits/p1']}><Routes><Route path="/audits/:id" element={<AuditPage />} /></Routes></MemoryRouter>)
const toggle = () => screen.findByRole('button', { name: /^Flagged by AI/ })

beforeEach(() => {
  sentBack.rows = []
  for (const m of [sugg, vi.mocked(api.getLatestRun), vi.mocked(api.getSources), vi.mocked(db.fetchProjectComplianceSummary), vi.mocked(api.postDecision), vi.mocked(db.upsertAuditResult)]) m.mockReset()
  vi.mocked(db.fetchProjectComplianceSummary).mockResolvedValue({ p1: { percentage: 0, answered: 0, total: 3 } } as never)
  vi.mocked(api.getLatestRun).mockResolvedValue({ run: makeRun(), pages: [] } as never)
  vi.mocked(api.getSources).mockResolvedValue({ source: null, permission: null } as never)
  sugg.mockResolvedValue(reply([FLAGGED_I1, PLAIN_I2, FLAGGED_I3]))
})

describe('flagged filter, counts and provenance on the audit page', () => {
  it('narrows the list to flagged suggestions and back', async () => {
    setup(); mount()
    await userEvent.click(await toggle())
    expect(screen.getByText('Item one')).toBeInTheDocument()
    expect(screen.queryByText('Item two')).toBeNull()
    expect(screen.getByText('Item three')).toBeInTheDocument() // from the other section
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(screen.getByText('Item two')).toBeInTheDocument()
  })

  it('keeps the keyboard on the filter that was pressed', async () => {
    setup(); mount()
    const filter = await toggle()
    await userEvent.click(filter)
    expect(filter).toHaveFocus()
    expect(filter).toHaveAttribute('aria-pressed', 'true')
  })

  it('has no filter when there are no suggestions', async () => {
    setup(); sugg.mockResolvedValue(reply([])); mount()
    await waitFor(() => expect(sugg).toHaveBeenCalled())
    await screen.findByText('Item one')
    expect(screen.queryByRole('button', { name: /^Flagged by AI/ })).toBeNull()
  })

  it('has no AI filter and no flagged counts for the Head Auditor, who sees no AI results in the checklist', async () => {
    setup({ role: 'head_auditor' }); mount()
    // Nothing on the head auditor's page says that the suggestions have loaded, so wait for the load itself.
    await waitFor(() => expect(sugg).toHaveBeenCalled())
    await act(async () => { await sugg.mock.results[0].value; await new Promise((done) => setTimeout(done, 0)) })
    expect(screen.queryByRole('button', { name: /^Flagged by AI/ })).toBeNull()
    expect(screen.queryByLabelText(/flagged by AI/)).toBeNull()
    expect(screen.queryByRole('option', { name: /flagged by AI/ })).toBeNull()
  })

  it('shows the flagged count per category, only when above zero', async () => {
    setup(); mount()
    await toggle()
    expect(screen.getByRole('option', { name: /Alpha.*1 flagged by AI/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Beta.*1 flagged by AI/ })).toBeInTheDocument()
    expect(screen.getByLabelText('1 flagged by AI')).toBeInTheDocument() // Alpha is expanded in the side navigation; Beta is collapsed
  })

  it('shows no count for a category without flagged suggestions', async () => {
    setup(); sugg.mockResolvedValue(reply([FLAGGED_I1, PLAIN_I2])); mount()
    await toggle()
    expect(screen.getByRole('option', { name: /Alpha.*1 flagged by AI/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /^\d+\.\d+ Beta/ }).textContent).not.toMatch(/flagged by AI/)
  })

  it('goes back to the whole section when the auditor chooses one', async () => {
    setup(); mount()
    await userEvent.click(await toggle())
    await userEvent.selectOptions(screen.getByRole('combobox'), 'Beta')
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Item three')).toBeInTheDocument()
    expect(screen.queryByText('Item one')).toBeNull()
  })

  it('leaves progress and Submit alone while it is on', async () => {
    // i2 is unflagged and unanswered: it is hidden by the filter but still stops Submit
    setup({ responses: { p1__i1: resp('i1', 'compliant'), p1__i3: resp('i3', 'compliant') } }); mount()
    await userEvent.click(await toggle())
    expect(screen.queryByText('Item two')).toBeNull()
    expect(screen.getByText('2 of 3 answered')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Submit for Review/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByText('Item two')).toBeInTheDocument()
  })

  it('enables Submit with the filter on once every item is answered', async () => {
    setup({ responses: { p1__i1: resp('i1', 'compliant'), p1__i2: resp('i2', 'compliant'), p1__i3: resp('i3', 'compliant') } }); mount()
    await userEvent.click(await toggle())
    expect(screen.getByRole('button', { name: /Submit for Review/ })).toBeEnabled()
  })

  it('keeps the auditor\'s own flags apart from the AI\'s', async () => {
    setup({ responses: { p1__i2: resp('i2', 'needs_review') } }); mount()
    await userEvent.click(await toggle())
    expect(screen.queryByText('Item two')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Flagged 1' }))
    expect(screen.getByText('Item two')).toBeInTheDocument()
    expect(screen.queryByText('Item one')).toBeNull()
  })

  it('jumping to an item the filter hides turns the filter off so the item shows', async () => {
    sentBack.rows = [{ id: 'n1', projectId: 'p1', itemId: 'i2', userId: 'u1', sentBy: 'h', note: 'Look again', sentAt: '2027-01-02T10:00:00.000Z', answeredAt: null, answerWhenSent: null }]
    setup({ responses: { p1__i2: resp('i2', 'needs_review') } }); mount()
    await userEvent.click(await toggle())
    expect(screen.queryByText('Item two')).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Sent back (1)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Go to the question' }))
    expect(await screen.findByText('Item two')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Flagged by AI/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('answers the flagged items through the same controls while filtering', async () => {
    setup(); vi.mocked(db.upsertAuditResult).mockResolvedValue(undefined as never)
    sugg.mockResolvedValue(reply([makeSuggestion({ id: 's1', itemId: 'i1', suggestedResult: null, flags: [FLAG] })]))
    mount()
    await userEvent.click(await toggle())
    const row = screen.getByText('Item one').closest('[class*="px-6 py-5"]') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: /^Yes$/ }))
    await waitFor(() => expect(db.upsertAuditResult).toHaveBeenCalledWith('p1', 'i1', 'u1', 'g1', 'compliant', ''))
  })

  it('shows the source of the Head Auditor result: accepted, overridden and manual', async () => {
    setup({ role: 'head_auditor', responses: { p1__i1: resp('i1', 'compliant'), p1__i2: resp('i2', 'partially'), p1__i3: resp('i3', 'compliant') } })
    sugg.mockResolvedValue(reply(
      [FLAGGED_I1, PLAIN_I2],
      [
        makeDecision({ suggestionId: 's1', itemId: 'i1', decision: 'accepted', suggestedResult: 'yes', finalResult: 'compliant' }),
        makeDecision({ id: 'd2', suggestionId: 's2', itemId: 'i2', decision: 'overridden', suggestedResult: 'yes', finalResult: 'partially', overrideReason: '<script>x</script>' }),
      ],
    ))
    const { container } = mount()
    await screen.findByText('AI suggested Yes · accepted')
    expect(screen.getByText('AI suggested Yes · overridden to Partially: <script>x</script>')).toBeInTheDocument()
    expect(container.querySelector('script')).toBeNull()
  })

  it('shows Manual for an answer with no decision and nothing for an unanswered item', async () => {
    setup({ role: 'head_auditor', responses: { p1__i1: resp('i1', 'compliant') } })
    sugg.mockResolvedValue(reply([]))
    mount()
    await screen.findByText('Item one')
    await waitFor(() => expect(screen.getAllByText('Manual')).toHaveLength(1))
  })
})

describe('answer options on the audit page', () => {
  const open = async (text: string) => {
    const line = await screen.findByRole('button', { name: new RegExp(text) })
    if (line.getAttribute('aria-expanded') === 'false') await userEvent.click(line)
  }
  it('shows an open item\'s answer options, and no line for an item without them', async () => {
    setup(); mount()
    await open('Item one')
    expect(screen.getByText(/^Answers:/)).toHaveTextContent('Answers: Yes · No · Partially · Not Determinable')
    await open('Item two')
    expect(screen.queryByText(/^Answers:/)).toBeNull()
  })

  it('adds "Needs company documents" to the answers line of an item that needs them', async () => {
    setup(); mount()
    await userEvent.selectOptions(screen.getByRole('combobox'), 'Beta')
    await open('Item three')
    expect(screen.getByText(/^Answers:/)).toHaveTextContent('Answers: Yes · Partially · No · Needs company documents')
  })
})
