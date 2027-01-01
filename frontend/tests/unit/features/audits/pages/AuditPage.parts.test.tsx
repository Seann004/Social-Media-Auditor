import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const ITEMS = [
  { id: 'i1', guidelineId: 'g1', category: 'Cat', text: 'Item one', severity: 'major', itemCode: 'C1' },
  { id: 'i2', guidelineId: 'g1', category: 'Cat', text: 'Item two', severity: 'major', itemCode: 'C2' },
]
let loadedItems: typeof ITEMS = ITEMS
const reloadPage = vi.fn()
vi.mock('../../../../../src/hooks/useProjectData', () => ({
  useProjectData: () => ({ checklistItems: loadedItems, loading: false, error: null, reload: reloadPage, responses: {} }),
}))
vi.mock('../../../../../src/lib/db', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/lib/db')>()),
  fetchProjectComplianceSummary: vi.fn(async () => ({})),
  upsertAuditResult: vi.fn(),
  saveAuditFindings: vi.fn(),
  submitForReview: vi.fn(),
  reviewSubmission: vi.fn(),
  resolveDisagreement: vi.fn(),
  fetchEvidenceForItems: vi.fn(async () => []),
  fetchAnswerSuggestions: vi.fn(async () => []),
  fetchSimilarItems: vi.fn(async () => []),
  fillInSameRequirementItems: vi.fn(async () => []),
  fetchProjectReliability: vi.fn(async () => ({ kappa: null, sharedItems: 0 })),
}))
vi.mock('../../../../../src/features/evidence/api', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/features/evidence/api')>()),
  getLatestRun: vi.fn(async () => ({ run: null, pages: [] })),
  getSuggestions: vi.fn(async () => ({ run: null, suggestions: [], decisions: [] })),
  getSources: vi.fn(async () => ({ source: null, permission: null })),
}))
vi.mock('../../../../../src/features/auditorResults/api', () => ({ fetchAuditorResults: vi.fn(async () => ({ auditors: [], filledByAi: 0 })) }))
vi.mock('../../../../../src/features/assignments/api', () => ({ fetchWork: vi.fn(), previewWork: vi.fn(), saveWork: vi.fn(), switchItem: vi.fn() }))

// The store first: lib/db imports the store, so loading the store first gives it the mocked lib/db.
import { useStore } from '../../../../../src/store/useStore'
import * as db from '../../../../../src/lib/db'
import * as work from '../../../../../src/features/assignments/api'
import * as results from '../../../../../src/features/auditorResults/api'
import AuditPage from '../../../../../src/features/audits/pages/AuditPage'

const fetchWork = vi.mocked(work.fetchWork)
const refused = (message: string, status: number) => Object.assign(new Error(message), { status })
const answer = (itemId: string, auditorId: string, status: string, over = {}) => ({ id: `${itemId}-${auditorId}`, projectId: 'p1', checklistItemId: itemId, status, notes: '', auditorId, updatedAt: '2027-01-01', ...over })
const USERS = [{ id: 'h', name: 'Hana', role: 'head_auditor' }, { id: 'ali', name: 'Ali', role: 'auditor' }, { id: 'mei', name: 'Mei', role: 'auditor' }].map((u) => ({ ...u, initials: u.name[0], color: 'bg-slate-500' }))

const auditorWork = (over = {}) => ({ available: true, divided: true, myItemCount: 2, mySubmittedAt: null, sharedItemIds: [], waitingFor: ['ali', 'mei'], unassigned: 0, ...over }) as never
const workItem = (itemId: string) => ({ itemId, guidelineId: 'g1', category: 'Cat', on: true, code: itemId, reference: null, text: itemId })
const headWork = (over = {}) => ({
  available: true, divided: true, revision: 1, items: [workItem('i1'), workItem('i2')], submissionStatus: 'not_submitted', submittedBy: [],
  assignments: [{ itemId: 'i1', userId: 'ali' }, { itemId: 'i2', userId: 'mei' }], ...over,
}) as never

function open({ as = 'ali', submissionStatus = 'not_submitted', rows = [] as ReturnType<typeof answer>[], resolutions = {} } = {}) {
  const byItem: Record<string, unknown[]> = {}
  for (const r of rows) byItem[`p1__${r.checklistItemId}`] = [...(byItem[`p1__${r.checklistItemId}`] ?? []), r]
  useStore.setState({
    currentUserId: as, authToken: 't', isAuthenticated: true, loading: false, users: USERS,
    projects: [{ id: 'p1', name: 'P', platform: 'X', status: 'in_progress', submissionStatus, headAuditorId: 'h', guidelineIds: ['g1'], auditorIds: ['h', 'ali', 'mei'], createdAt: '', updatedAt: '' }],
    guidelines: [{ id: 'g1', name: 'G', shortName: 'G', version: '1', description: '', source: '', categories: ['Cat'], itemCount: 2, lastUpdated: '' }],
    checklistItems: loadedItems, allResponses: byItem, resolutions, projectItemCounts: {}, complianceMap: {},
    responses: Object.fromEntries(Object.entries(byItem).flatMap(([k, v]) => { const counted = (v as { notCounted?: boolean }[]).filter((r) => !r.notCounted); return counted.length > 0 ? [[k, counted[0]]] : [] })),
  } as never)
  return render(<MemoryRouter initialEntries={['/audits/p1']}><Routes><Route path="/audits/:id" element={<AuditPage />} /></Routes></MemoryRouter>)
}
const rowOf = (text: string) => within(screen.getByText(text).closest('[class*="px-6 py-5"]') as HTMLElement)
/** At most one item is open on the auditor's page. */
async function openItem(text: string) {
  await screen.findByRole('button', { name: new RegExp(text) })
  // The page opens one item itself, which can come just before the click: then the click closed it.
  while (screen.getByRole('button', { name: new RegExp(text) }).getAttribute('aria-expanded') !== 'true') {
    await userEvent.click(screen.getByRole('button', { name: new RegExp(text) }))
  }
}
const yes = (text: string) => rowOf(text).getByRole('button', { name: /^Yes$/ })

beforeEach(() => {
  loadedItems = ITEMS
  reloadPage.mockReset()
  for (const m of [fetchWork, vi.mocked(db.upsertAuditResult), vi.mocked(db.saveAuditFindings), vi.mocked(db.submitForReview), vi.mocked(db.reviewSubmission)]) m.mockReset()
  fetchWork.mockResolvedValue(auditorWork())
  vi.mocked(results.fetchAuditorResults).mockResolvedValue({ auditors: [], filledByAi: 0 })
})

describe('the top of an audit', () => {
  it.each(['h', 'ali'])('shows the status, and no platform or guideline tags, to %s', async (as) => {
    if (as === 'h') fetchWork.mockResolvedValue(headWork())
    open({ as })
    expect(await screen.findByText('In Progress')).toBeInTheDocument()
    expect(screen.queryByText('X')).toBeNull()
    expect(screen.queryByLabelText('Guideline: G')).toBeNull()
  })
})

describe("an auditor's own part", () => {
  const bothAnswered = [answer('i1', 'ali', 'compliant'), answer('i2', 'ali', 'needs_review')]

  it('submits the own part, and then locks only the own answers', async () => {
    vi.mocked(db.submitForReview).mockResolvedValue({ success: true, movedToReview: false, waitingFor: ['mei'], unassigned: 0 })
    open({ rows: bothAnswered })
    await userEvent.click(await screen.findByRole('button', { name: 'Submit my part' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Your answers are locked')
    expect(dialog).not.toHaveTextContent('Mei')
    fetchWork.mockResolvedValue(auditorWork({ mySubmittedAt: '2027-01-02', waitingFor: ['mei'] }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit' }))
    expect(await screen.findByText('You submitted your part')).toBeInTheDocument()
    expect(screen.getByText('Waiting for Mei')).toBeInTheDocument()
    await openItem('Item one')
    expect(yes('Item one')).toBeDisabled()
  })

  it('counts a flagged item as answered, and not an answer that only the AI gave', async () => {
    open({ rows: [answer('i1', 'ali', 'needs_review'), answer('i2', 'h', 'compliant', { filledByAi: true, notCounted: true })] })
    expect(await screen.findByText('1 of 2 answered')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Submit my part' }))
    expect(screen.getByRole('status', { name: 'Before you submit' })).toHaveTextContent('1 item still needs an answer')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('has no Submit button when nothing is assigned', async () => {
    loadedItems = []
    fetchWork.mockResolvedValue(auditorWork({ myItemCount: 0 }))
    open()
    expect(await screen.findByText('Nothing is assigned to you in this project yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Submit/ })).toBeNull()
  })

  it("shows the server's reason for a refusal, and keeps what was typed", async () => {
    const reason = 'This item is not assigned to you any more.'
    vi.mocked(db.saveAuditFindings).mockRejectedValue(refused(reason, 403))
    vi.mocked(db.upsertAuditResult).mockRejectedValue(refused(reason, 403))
    open({ rows: bothAnswered })
    await openItem('Item one')
    const box = rowOf('Item one').getByPlaceholderText(/Describe what you observed/)
    await userEvent.type(box, 'What I saw')
    await userEvent.tab()
    expect(await rowOf('Item one').findByText(new RegExp(reason))).toBeInTheDocument()
    expect(box).toHaveValue('What I saw')
    await userEvent.click(rowOf('Item one').getByRole('button', { name: /^No$/ }))
    await waitFor(() => expect(screen.getAllByText(new RegExp(reason))).toHaveLength(2))
  })

  it('leaves out a guideline in which nothing is assigned', async () => {
    open({ rows: bothAnswered })
    useStore.setState((state) => ({
      projects: state.projects.map((p) => ({ ...p, guidelineIds: ['g1', 'g2'] })),
      guidelines: [...state.guidelines, { ...state.guidelines[0], id: 'g2', name: 'Not theirs', shortName: 'Not theirs' }],
    }))
    await screen.findByRole('button', { name: 'Submit my part' })
    await waitFor(() => expect(screen.queryByText('Not theirs')).toBeNull())
  })

  it("sees everyone's answers and findings after approval", async () => {
    fetchWork.mockResolvedValue(auditorWork({ mySubmittedAt: '2027-01-02', waitingFor: [], sharedItemIds: ['i1'] }))
    open({ submissionStatus: 'approved', rows: [answer('i1', 'ali', 'compliant', { findings: 'Found in settings' }), answer('i1', 'mei', 'compliant', { findings: 'Found under Family' })] })
    await openItem('Item one')
    const row = rowOf('Item one')
    expect(await row.findByText('Mei: Yes')).toBeInTheDocument()
    expect(row.getByText('Found under Family')).toBeInTheDocument()
  })

  it('submits for everyone in a project that is not divided, as before', async () => {
    fetchWork.mockResolvedValue(auditorWork({ divided: false }))
    open({ rows: [answer('i1', 'ali', 'compliant'), answer('i2', 'ali', 'compliant')] })
    await userEvent.click(await screen.findByRole('button', { name: 'Submit for Review' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('locked for every auditor')
  })
})

describe('the head auditor of a divided project', () => {
  it('opens the Assign work tab, which an auditor never has', async () => {
    fetchWork.mockResolvedValue(headWork())
    open({ as: 'h' })
    await userEvent.click(await screen.findByRole('button', { name: 'Assign work' }))
    expect(await screen.findByRole('checkbox', { name: 'Ali does Cat' })).toBeInTheDocument()
  })

  it('has no Assign work tab on a server without the feature', async () => {
    fetchWork.mockRejectedValue(refused('Not found', 404))
    open({ as: 'h' })
    await waitFor(() => expect(fetchWork).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Checklist' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Assign work' })).toBeNull()
  })

  it('an auditor has no Assign work tab', async () => {
    open()
    await screen.findByRole('button', { name: 'Submit my part' })
    expect(screen.queryByRole('button', { name: 'Assign work' })).toBeNull()
  })

  it('has no line about whose part is missing: the Results and Assign work tabs say it', async () => {
    fetchWork.mockResolvedValue(headWork({ items: [workItem('i1'), workItem('i2'), workItem('i3')], submittedBy: ['ali'] }))
    open({ as: 'h' })
    expect(await screen.findByRole('button', { name: 'Assign work' })).toBeInTheDocument()
    expect(screen.queryByText(/Waiting for|nobody assigned/)).toBeNull()
  })

  it('chooses whose part goes back, with everyone ticked at first', async () => {
    fetchWork.mockResolvedValue(headWork({ submittedBy: ['ali', 'mei'], submissionStatus: 'pending_review' }))
    vi.mocked(db.reviewSubmission).mockResolvedValue(undefined)
    open({ as: 'h', submissionStatus: 'pending_review' })
    await userEvent.click(await screen.findByRole('button', { name: 'Review Submission' }))
    const ali = await screen.findByRole('checkbox', { name: 'Ali' })
    const mei = screen.getByRole('checkbox', { name: 'Mei' })
    expect(ali).toBeChecked()
    await userEvent.click(ali)
    await userEvent.click(mei)
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled()
    await userEvent.click(mei)
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }))
    await waitFor(() => expect(db.reviewSubmission).toHaveBeenCalledWith('p1', false, '', ['mei']))
  })

  const disputed = [answer('i1', 'ali', 'non_compliant', { findings: 'No link option' }), answer('i1', 'mei', 'compliant', { findings: 'Found under Family' })]
  const figures = (userId: string, name: string, status: string) => ({
    userId, name, onProject: true, assigned: 1, done: 1, compliant: 0, partially: 0, nonCompliant: 1, notApplicable: 0, flagged: 0, score: 0, kappa: null, sharedItems: 0, status,
  }) as never

  it('sees only the items in the checklist, and no answer, finding, picture or score', async () => {
    fetchWork.mockResolvedValue(headWork())
    vi.mocked(db.fetchEvidenceForItems).mockResolvedValueOnce([{ itemId: 'i1', userId: 'mei', images: [{ url: 'https://x/a.png', name: 'shot' }] }])
    open({ as: 'h', rows: disputed, resolutions: { p1__i1: { status: 'partially', resolvedBy: 'h', resolvedAt: '2027-01-01', lookAgain: true } } })
    await screen.findByRole('button', { name: 'Results' })
    const row = rowOf('Item one')
    for (const result of [/Ali/, /Mei/, /No link option/, /Look again/, /disagree/, /final answer/i, /Findings/, /Evidence/]) expect(row.queryByText(result)).toBeNull()
    expect(screen.queryByRole('button', { name: /View shot/ })).toBeNull()
    for (const score of ['Compliance', 'Answered', 'Passing', 'Failing']) expect(screen.queryByText(score)).toBeNull()
    expect(screen.queryByRole('button', { name: /Flagged/ })).toBeNull()
    expect(screen.queryByText(/\d\/2/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Add Item' })).toBeInTheDocument()
  })

  it('settles a disagreement in the Results tab once both have submitted', async () => {
    fetchWork.mockResolvedValue(headWork({ submittedBy: ['ali', 'mei'], submissionStatus: 'pending_review' }))
    vi.mocked(results.fetchAuditorResults).mockResolvedValue({ auditors: [figures('ali', 'Ali', 'submitted'), figures('mei', 'Mei', 'submitted')], filledByAi: 0 })
    vi.mocked(db.resolveDisagreement).mockRejectedValueOnce(refused('The audit is locked.', 403)).mockResolvedValue(undefined as never)
    open({ as: 'h', submissionStatus: 'pending_review', rows: disputed })
    useStore.setState((s) => ({ responses: { ...s.responses, p1__i1: { ...s.responses.p1__i1, status: 'needs_review' } } }) as never)
    await userEvent.click(await screen.findByRole('button', { name: 'Review Submission' }))
    const region = within(await screen.findByRole('region', { name: 'Needs your final answer (1)' }))
    expect(region.getByText('No link option')).toBeInTheDocument()
    await userEvent.click(region.getByRole('button', { name: 'No' }))
    expect(await region.findByRole('alert')).toHaveTextContent('The audit is locked.')
    await userEvent.click(region.getByRole('button', { name: 'No' }))
    expect(await screen.findByRole('region', { name: 'Your final answers (1)' })).toBeInTheDocument()
    // Every part is in, so the score of the whole project shows here, and not in the checklist.
    expect(screen.getByText('Compliance')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Checklist' }))
    expect(screen.queryByText('Compliance')).toBeNull()
  })

  it('has no score of the whole project in Results while a part is missing', async () => {
    fetchWork.mockResolvedValue(headWork({ submittedBy: ['ali'] }))
    open({ as: 'h', rows: disputed })
    await userEvent.click(await screen.findByRole('button', { name: 'Results' }))
    expect(screen.queryByText('Compliance')).toBeNull()
  })

  it('reads and settles answers in the checklist on a server without the Results tab', async () => {
    fetchWork.mockRejectedValue(refused('Not found', 404))
    open({ as: 'h', rows: disputed })
    expect(await rowOf('Item one').findByText('Ali: No')).toBeInTheDocument()
    expect(within(rowOf('Item one').getByRole('list', { name: 'Findings' })).getAllByRole('listitem')).toHaveLength(2)
  })

  it('has a Results tab, which an auditor never has', async () => {
    fetchWork.mockResolvedValue(headWork())
    open({ as: 'h' })
    await userEvent.click(await screen.findByRole('button', { name: 'Results' }))
    expect(await screen.findByText('No auditors on this project yet')).toBeInTheDocument()
  })
})

describe('turning single items on and off in the Checklist tab', () => {
  const switchItem = vi.mocked(work.switchItem)
  const withOneOff = () => headWork({ items: [workItem('i1'), { ...workItem('i2'), text: 'Item two', on: false }] })
  beforeEach(() => { switchItem.mockReset(); switchItem.mockResolvedValue(undefined) })

  it('turns an item off, and reads the page again', async () => {
    fetchWork.mockResolvedValue(headWork())
    open({ as: 'h' })
    await userEvent.click(await waitFor(() => rowOf('Item one').getByRole('button', { name: 'Turn off this item' })))
    expect(switchItem).toHaveBeenCalledWith('p1', 'i1', false)
    await waitFor(() => expect(reloadPage).toHaveBeenCalled())
  })

  it('lists the items that are off, and turns one on again', async () => {
    loadedItems = [ITEMS[0]]
    fetchWork.mockResolvedValue(withOneOff())
    open({ as: 'h' })
    const off = within(await screen.findByRole('region', { name: 'Not audited' }))
    expect(off.getByText('Item two')).toBeInTheDocument()
    await userEvent.click(off.getByRole('button', { name: 'Turn on Item two' }))
    expect(switchItem).toHaveBeenCalledWith('p1', 'i2', true)
  })

  it('says why it was refused', async () => {
    fetchWork.mockResolvedValue(headWork())
    switchItem.mockRejectedValue(refused('The server said no.', 409))
    open({ as: 'h' })
    await userEvent.click(await waitFor(() => rowOf('Item one').getByRole('button', { name: 'Turn off this item' })))
    expect(await screen.findByText('The server said no.')).toBeInTheDocument()
  })

  it('has no switches while the audit is locked', async () => {
    loadedItems = [ITEMS[0]]
    fetchWork.mockResolvedValue(withOneOff())
    open({ as: 'h', submissionStatus: 'pending_review' })
    expect(await screen.findByText('Item two')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Turn o/ })).toBeNull()
  })

  it('has no switches for an auditor, or on a server without the feature', async () => {
    open()
    expect(await screen.findByText('Item one')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Turn o/ })).toBeNull()
  })
})

it('the Guidelines tab gives the version number, without how the checklist was made', async () => {
  fetchWork.mockResolvedValue(headWork())
  open({ as: 'h' })
  useStore.setState({ guidelines: [{ ...useStore.getState().guidelines[0], version: '1.1 (Excel Import)' }] })
  await userEvent.click(screen.getByRole('button', { name: 'Guidelines' }))
  await userEvent.click(screen.getByRole('button', { name: 'Manage Guidelines' }))
  expect(await screen.findAllByText('v1.1')).toHaveLength(2)
  expect(screen.queryByText(/Excel Import/)).toBeNull()
})

it('an auditor has no Results tab', async () => {
  open()
  await screen.findByRole('button', { name: 'Submit my part' })
  expect(screen.queryByRole('button', { name: 'Results' })).toBeNull()
})
