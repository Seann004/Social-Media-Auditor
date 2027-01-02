import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const item = (id: string, text: string, over = {}) => ({ id, guidelineId: 'g1', category: 'Accounts', text, severity: 'major', reference: '2.3', ...over })
const ITEMS = [
  item('i1', 'Is there an age limit?', { itemCode: 'A-1', answerOptions: 'Yes/Partially/No', evidenceSource: 'documents', verbatimClauseText: 'Users must be 13 or older.', helpText: 'Look at the sign-up page.' }),
  item('i2', 'Is the birthday asked?'),
  item('i3', 'Is there a report button?', { category: 'Safety' }),
  item('i4', 'Are ads marked?', { guidelineId: 'g2', category: 'Ads' }),
]
vi.mock('../../../../../src/hooks/useProjectData', () => ({
  useProjectData: () => ({ checklistItems: ITEMS, loading: false, error: null, reload: vi.fn(), responses: {} }),
}))
vi.mock('../../../../../src/lib/db', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/lib/db')>()),
  fetchProjectComplianceSummary: vi.fn(async () => ({})),
  upsertAuditResult: vi.fn(),
  saveAuditFindings: vi.fn(),
  submitForReview: vi.fn(),
  fetchEvidenceForItems: vi.fn(async () => []),
  fetchAnswerSuggestions: vi.fn(async () => []),
  dismissAnswerSuggestion: vi.fn(),
  acceptAnswerSuggestions: vi.fn(),
  fetchSimilarItems: vi.fn(async () => []),
  fillInSameRequirementItems: vi.fn(async () => []),
  fetchProjectReliability: vi.fn(async () => ({ kappa: null, sharedItems: 0 })),
}))
vi.mock('../../../../../src/features/evidence/api', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/features/evidence/api')>()),
  getLatestRun: vi.fn(async () => ({ run: null, pages: [] })),
  getSuggestions: vi.fn(),
  getSources: vi.fn(async () => ({ source: null, permission: null })),
  postDecision: vi.fn(),
}))
vi.mock('../../../../../src/features/assignments/api', () => ({ fetchWork: vi.fn(), previewWork: vi.fn(), saveWork: vi.fn(), switchItem: vi.fn() }))
vi.mock('../../../../../src/features/sendBack/api', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/features/sendBack/api')>()),
  fetchSendBacks: vi.fn(async () => []),
}))

// The store first: lib/db imports the store, so loading the store first gives it the mocked lib/db.
import { useStore } from '../../../../../src/store/useStore'
import * as db from '../../../../../src/lib/db'
import * as work from '../../../../../src/features/assignments/api'
import * as evidence from '../../../../../src/features/evidence/api'
import * as sendBack from '../../../../../src/features/sendBack/api'
import { makeRun, makeSuggestion } from '../../../../../src/features/evidence/testFixtures'
import AuditPage from '../../../../../src/features/audits/pages/AuditPage'

const answer = (itemId: string, status: string, over = {}) => ({ id: `r-${itemId}`, projectId: 'p1', checklistItemId: itemId, status, notes: '', auditorId: 'ali', updatedAt: '2027-01-01', ...over })
type Answer = ReturnType<typeof answer>
const part = (over = {}) => ({ available: true, divided: true, myItemCount: 4, mySubmittedAt: null, sharedItemIds: ['i1'], waitingFor: ['ali'], unassigned: 0, ...over }) as never

function open({ rows = [] as Answer[], notes = '', submissionStatus = 'not_submitted' } = {}) {
  const byKey = Object.fromEntries(rows.map((r) => [`p1__${r.checklistItemId}`, r]))
  useStore.setState({
    currentUserId: 'ali', authToken: 't', isAuthenticated: true, loading: false,
    users: [{ id: 'h', name: 'Hana', role: 'head_auditor', initials: 'H', color: '' }, { id: 'ali', name: 'Ali', role: 'auditor', initials: 'A', color: '' }],
    projects: [{ id: 'p1', name: 'TikTok audit', platform: 'X', notes, status: 'in_progress', submissionStatus, headAuditorId: 'h', guidelineIds: ['g1', 'g2'], auditorIds: ['h', 'ali'], createdAt: '', updatedAt: '' }],
    guidelines: [
      { id: 'g1', name: 'Guide one', shortName: 'G1', version: '1', description: '', source: '', categories: ['Accounts', 'Safety'], itemCount: 3, lastUpdated: '' },
      { id: 'g2', name: 'Guide two', shortName: 'G2', version: '1', description: '', source: '', categories: ['Ads'], itemCount: 1, lastUpdated: '' },
    ],
    checklistItems: ITEMS, resolutions: {}, projectItemCounts: {}, complianceMap: {},
    responses: byKey, allResponses: Object.fromEntries(Object.entries(byKey).map(([k, v]) => [k, [v]])),
  } as never)
  return render(<MemoryRouter initialEntries={['/audits/p1']}><Routes><Route path="/audits/:id" element={<AuditPage />} /></Routes></MemoryRouter>)
}

const line = (text: string) => screen.getByRole('button', { name: new RegExp(text.replace('?', '\\?')) })
const isOpen = (text: string) => line(text).getAttribute('aria-expanded') === 'true'
const opened = (text: string) => waitFor(() => expect(isOpen(text)).toBe(true))
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))
const filter = (name: string) => screen.queryByRole('button', { name: new RegExp(`^${name}( \\d+)?$`) })
const findings = () => screen.getByLabelText('Findings')
const suggestYes = () => vi.mocked(evidence.getSuggestions).mockResolvedValue({
  run: makeRun(), suggestions: [makeSuggestion({ id: 's1', itemId: 'i1', suggestedResult: 'yes', reason: 'The page says 13+.' })], decisions: [],
} as never)

beforeEach(() => {
  for (const m of [db.upsertAuditResult, db.saveAuditFindings, db.submitForReview, db.acceptAnswerSuggestions, db.dismissAnswerSuggestion]) vi.mocked(m).mockReset()
  vi.mocked(evidence.postDecision).mockReset()
  vi.mocked(db.fetchAnswerSuggestions).mockReset().mockResolvedValue([])
  vi.mocked(sendBack.fetchSendBacks).mockReset().mockResolvedValue([])
  vi.mocked(work.fetchWork).mockReset().mockResolvedValue(part())
  vi.mocked(evidence.getSuggestions).mockReset().mockResolvedValue({ run: null, suggestions: [], decisions: [] } as never)
})

describe('one item open at a time', () => {
  it('opens on the first item without an answer', async () => {
    open({ rows: [answer('i1', 'compliant')] })
    await opened('Is the birthday asked?')
    expect(isOpen('Is there an age limit?')).toBe(false)
    expect(line('Is there an age limit?')).toHaveTextContent('Yes')
  })

  it('opens on a later section or guideline when the earlier ones are answered', async () => {
    open({ rows: [answer('i1', 'compliant'), answer('i2', 'compliant'), answer('i3', 'compliant')] })
    await opened('Are ads marked?')
  })

  it('leaves the auditor on an item they opened while the page was still loading', async () => {
    let arrive: (v: never) => void = () => {}
    vi.mocked(work.fetchWork).mockReturnValue(new Promise((r) => { arrive = r as never }))
    open()
    await userEvent.click(line('Is the birthday asked?'))
    await act(async () => { arrive(part()); await new Promise((r) => setTimeout(r, 30)) })
    expect(isOpen('Is the birthday asked?')).toBe(true)
  })

  it('keeps a filter that was chosen while the page was still loading', async () => {
    let arrive: (v: never) => void = () => {}
    vi.mocked(work.fetchWork).mockReturnValue(new Promise((r) => { arrive = r as never }))
    open({ rows: [answer('i1', 'needs_review')] })
    await userEvent.click(screen.getByRole('button', { name: 'Flagged 1' }))
    await act(async () => { arrive(part()); await new Promise((r) => setTimeout(r, 30)) })
    expect(screen.getByRole('button', { name: 'Flagged 1' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('stays on the Sent back tab when it was chosen while the page was still loading', async () => {
    vi.mocked(sendBack.fetchSendBacks).mockResolvedValue([{ id: 'n1', projectId: 'p1', itemId: 'i2', userId: 'ali', sentBy: 'h', note: 'Look again', sentAt: '2027-01-02T10:00:00.000Z', answeredAt: null, answerWhenSent: null }] as never)
    let arrive: (v: never) => void = () => {}
    vi.mocked(work.fetchWork).mockReturnValue(new Promise((r) => { arrive = r as never }))
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Sent back (1)' }))
    await act(async () => { arrive(part()); await new Promise((r) => setTimeout(r, 30)) })
    expect(screen.getByRole('button', { name: 'Go to the question' })).toBeInTheDocument()
  })

  it('closes the open item when another one is opened, and when it is clicked again', async () => {
    open()
    await opened('Is there an age limit?')
    await userEvent.click(line('Is the birthday asked?'))
    await opened('Is the birthday asked?')
    expect(isOpen('Is there an age limit?')).toBe(false)
    await userEvent.click(line('Is the birthday asked?'))
    expect(isOpen('Is the birthday asked?')).toBe(false)
  })

  it('saves typed Findings when another item is opened', async () => {
    open({ rows: [answer('i2', 'compliant')] })
    await opened('Is there an age limit?')
    await userEvent.click(line('Is the birthday asked?'))
    await userEvent.type(findings(), 'Asked at sign-up')
    await userEvent.click(line('Is there an age limit?'))
    await waitFor(() => expect(db.saveAuditFindings).toHaveBeenCalledWith('p1', 'i2', 'ali', 'Asked at sign-up'))
  })

  it('goes on to the next item without an answer, in the next section too', async () => {
    open({ rows: [answer('i2', 'compliant')] })
    await opened('Is there an age limit?')
    await click('Next')
    await opened('Is there a report button?')
  })

  it('says so when every item is answered', async () => {
    open({ rows: ITEMS.map((i) => answer(i.id, 'compliant')) })
    await userEvent.click(await screen.findByRole('button', { name: /age limit/ }))
    expect(screen.getByText('Every item is answered.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
  })
})

describe('the open item', () => {
  it('keeps Findings typed before an answer, and saves them once one is chosen', async () => {
    open()
    await opened('Is there an age limit?')
    expect(screen.getByRole('button', { name: 'Add photo' })).toBeDisabled()
    await userEvent.type(findings(), 'Seen at sign-up')
    await userEvent.tab()
    expect(db.saveAuditFindings).not.toHaveBeenCalled()
    expect(screen.getByText('Choose an answer to save this.')).toBeInTheDocument()
    await click('Yes')
    await waitFor(() => expect(db.saveAuditFindings).toHaveBeenCalledWith('p1', 'i1', 'ali', 'Seen at sign-up'))
    expect(vi.mocked(db.upsertAuditResult).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(db.saveAuditFindings).mock.invocationCallOrder[0])
    expect(screen.getByRole('button', { name: 'Add photo' })).toBeEnabled()
    expect(screen.queryByText('Choose an answer to save this.')).toBeNull()
  })

  it('shows the message and keeps the text when saving Findings fails, also on the closed line', async () => {
    vi.mocked(db.saveAuditFindings).mockRejectedValue(new Error('offline'))
    open({ rows: [answer('i1', 'compliant')] })
    await userEvent.click(await screen.findByRole('button', { name: /age limit/ }))
    await userEvent.type(findings(), 'Seen')
    await userEvent.tab()
    expect(await screen.findByText(/Your text is still here/)).toBeInTheDocument()
    expect(findings()).toHaveValue('Seen')
    await userEvent.click(line('Is the birthday asked?'))
    await waitFor(() => expect(line('Is there an age limit?')).toHaveTextContent('Not saved'))
  })

  it('shows the number, clause and severity above the question of the open item only', async () => {
    open()
    await opened('Is there an age limit?')
    const clause = screen.getByRole('button', { name: '2.3' })
    expect(screen.getByText('Major')).toBeInTheDocument()
    expect(screen.getAllByText('A-1')).toHaveLength(1)
    expect(clause.compareDocumentPosition(line('Is there an age limit?')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Clause and help' })).toBeNull()
  })

  it('opens the clause wording from its tag and the guidance from Help, in a pop-up', async () => {
    open()
    await opened('Is there an age limit?')
    await click('2.3')
    expect(within(screen.getByRole('dialog')).getByText('Users must be 13 or older.')).toBeInTheDocument()
    await click('Dismiss')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await click('Help')
    expect(within(screen.getByRole('dialog')).getByText('Look at the sign-up page.')).toBeInTheDocument()
    await click('Dismiss')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(isOpen('Is there an age limit?')).toBe(true)
  })

  it('does not list the answers in words above the buttons, or where the evidence is', async () => {
    open()
    await opened('Is there an age limit?')
    expect(screen.queryByText(/Answers:/)).toBeNull()
    expect(screen.queryByText(/Needs company documents/)).toBeNull()
  })

  it('has no Add note button, but still shows and edits a note that exists', async () => {
    open({ rows: [answer('i1', 'compliant', { notes: 'Old note' })] })
    await opened('Is the birthday asked?')
    expect(screen.queryByRole('button', { name: /note/i })).toBeNull()
    expect(screen.queryByLabelText('Notes')).toBeNull()
    await userEvent.click(line('Is there an age limit?'))
    await userEvent.type(screen.getByLabelText('Notes'), ' more')
    await userEvent.tab()
    await waitFor(() => expect(vi.mocked(db.upsertAuditResult).mock.calls[0]).toEqual(expect.arrayContaining(['Old note more'])))
  })

  it('says nothing about another auditor doing the item too', async () => {
    open()
    await opened('Is there an age limit?')
    expect(screen.queryByText(/another auditor/)).toBeNull()
  })

  it('shows the mark and the note of a question that was sent back', async () => {
    vi.mocked(sendBack.fetchSendBacks).mockResolvedValue([{ id: 'b', projectId: 'p1', itemId: 'i1', userId: 'ali', sentBy: 'h', note: 'Check the web version', sentAt: '2027-01-02T00:00:00Z', answeredAt: null, answerWhenSent: null }])
    open({ rows: [answer('i1', 'compliant')] })
    await waitFor(() => expect(line('Is there an age limit?')).toHaveTextContent('Sent back'))
    await userEvent.click(line('Is there an age limit?'))
    expect(screen.getByText('Check the web version')).toBeInTheDocument()
  })
})

describe('typed text is never lost', () => {
  const filled = (over = {}) => ({ itemId: 'i1', result: 'compliant', notes: '', findings: 'Old words', timeSubmitted: '2027-01-02T00:00:00Z', ...over }) as never

  it('keeps and saves typed Findings when the item is filled in from elsewhere', async () => {
    let fill: (v: never) => void = () => {}
    vi.mocked(db.fillInSameRequirementItems).mockReturnValueOnce(new Promise((r) => { fill = r as never }))
    open()
    await opened('Is there an age limit?')
    await userEvent.type(findings(), 'My own words')
    await act(async () => { fill([filled()] as never); await new Promise((r) => setTimeout(r, 30)) })
    expect(findings()).toHaveValue('My own words')
    await waitFor(() => expect(db.saveAuditFindings).toHaveBeenCalledWith('p1', 'i1', 'ali', 'My own words'))
  })

  it('shows the findings that came with a filled-in answer when nothing was typed', async () => {
    vi.mocked(db.fillInSameRequirementItems).mockResolvedValueOnce([filled()] as never)
    open()
    await userEvent.click(await screen.findByRole('button', { name: /age limit/ }))
    if (!isOpen('Is there an age limit?')) await userEvent.click(line('Is there an age limit?'))
    await waitFor(() => expect(findings()).toHaveValue('Old words'))
    expect(db.saveAuditFindings).not.toHaveBeenCalled()
  })

  it('saves the newest Findings when more is typed while the answer is being saved', async () => {
    let saved: () => void = () => {}
    vi.mocked(db.upsertAuditResult).mockReturnValueOnce(new Promise((r) => { saved = () => r(undefined as never) }))
    open()
    await opened('Is there an age limit?')
    await userEvent.type(findings(), 'First')
    await click('Yes')
    await userEvent.type(findings(), ' and second')
    await act(async () => { saved(); await new Promise((r) => setTimeout(r, 30)) })
    await waitFor(() => expect(db.saveAuditFindings).toHaveBeenCalled())
    for (const call of vi.mocked(db.saveAuditFindings).mock.calls) expect(call[3]).toBe('First and second')
  })

  it('marks a closed item whose typed Findings still wait for an answer', async () => {
    open()
    await opened('Is there an age limit?')
    await userEvent.type(findings(), 'Seen at sign-up')
    expect(line('Is there an age limit?')).not.toHaveTextContent('Not saved')
    await userEvent.click(line('Is the birthday asked?'))
    await waitFor(() => expect(line('Is there an age limit?')).toHaveTextContent('Not saved'))
  })

  it("does not ask for an answer to save another auditor's Findings", async () => {
    vi.mocked(work.fetchWork).mockResolvedValue(part({ divided: false }))
    open({ rows: [answer('i1', 'compliant', { auditorId: 'bea', findings: 'Seen by Bea' })] })
    await userEvent.click(line('Is there an age limit?'))
    await waitFor(() => expect(findings()).toHaveValue('Seen by Bea'))
    expect(screen.queryByText('Choose an answer to save this.')).toBeNull()
  })
})

describe('the keyboard', () => {
  it('goes along to the next item, but is left alone when the page opens', async () => {
    open()
    await opened('Is there an age limit?')
    await act(async () => { await new Promise((r) => setTimeout(r, 120)) })
    expect(document.body).toHaveFocus()
    await click('Next')
    await waitFor(() => expect(line('Is the birthday asked?')).toHaveFocus())
  })
})

describe('the AI suggestion', () => {
  it('folds once the answer matches it', async () => {
    suggestYes()
    vi.mocked(evidence.postDecision).mockResolvedValue({ answer: { status: 'compliant', findings: 'The page says 13+.', evidence: [] } } as never)
    open()
    const box = await screen.findByRole('region', { name: 'AI suggestion' })
    expect(within(box).getByText('The page says 13+.')).toBeInTheDocument()
    await click('Yes')
    await waitFor(() => expect(within(box).queryByText('The page says 13+.')).toBeNull())
    await userEvent.click(within(box).getByRole('button', { name: 'Show the AI suggestion' }))
    expect(within(box).getByText('The page says 13+.')).toBeInTheDocument()
  })

  it('opens when a different answer is chosen', async () => {
    suggestYes()
    vi.mocked(evidence.postDecision).mockResolvedValue({ answer: { status: 'non_compliant', findings: '', evidence: [] } } as never)
    open({ rows: [answer('i1', 'compliant')] })
    await userEvent.click(await screen.findByRole('button', { name: /age limit/ }))
    const box = await screen.findByRole('region', { name: 'AI suggestion' })
    expect(within(box).queryByText('The page says 13+.')).toBeNull()
    await click('No')
    expect(await within(box).findByText('The page says 13+.')).toBeInTheDocument()
  })

  it('is on the closed line until the item is answered', async () => {
    suggestYes()
    open()
    await opened('Is there an age limit?')
    await userEvent.click(line('Is there an age limit?'))
    expect(line('Is there an age limit?')).toHaveTextContent('AI: Yes')
  })
})

describe('the filter', () => {
  it('marks a flagged item and lists it, from any section', async () => {
    open()
    await opened('Is there an age limit?')
    expect(filter('Flagged')).toBeNull()
    await click('Flag')
    expect(line('Is there an age limit?')).toHaveTextContent('Flagged')
    await userEvent.click(line('Is there an age limit?'))
    await userEvent.click(screen.getByRole('button', { name: /2 Safety|Safety/ }))
    await userEvent.click(filter('Flagged')!)
    expect(filter('Flagged')).toHaveAttribute('aria-pressed', 'true')
    expect(line('Is there an age limit?')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /report button/ })).toBeNull()
  })

  it('shows one section with All, and the whole project with Not answered', async () => {
    open({ rows: [answer('i1', 'compliant')] })
    await opened('Is the birthday asked?')
    expect(screen.queryByRole('button', { name: /ads marked/ })).toBeNull()
    await userEvent.click(filter('Not answered')!)
    expect(line('Are ads marked?')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /age limit/ })).toBeNull()
    expect(filter('Not answered')).toHaveTextContent('3')
  })

  it('keeps an item that was just answered until the auditor moves on', async () => {
    open()
    await opened('Is there an age limit?')
    await userEvent.click(filter('Not answered')!)
    await click('Yes')
    await waitFor(() => expect(filter('Not answered')).toHaveTextContent('3'))
    expect(isOpen('Is there an age limit?')).toBe(true)
    await click('Next')
    await opened('Is the birthday asked?')
    expect(screen.queryByRole('button', { name: /age limit/ })).toBeNull()
  })

  it('has no Sent back choice: those questions have their own tab', async () => {
    open()
    await opened('Is there an age limit?')
    expect(filter('Sent back')).toBeNull()
  })

  it('lists answers from earlier audits, which can be used or dismissed', async () => {
    const earlier = (itemId: string) => ({
      itemId, guidelineId: 'g1', suggestedStatus: 'compliant', relation: 'equivalent', sourceProjectId: 'p0', sourceProjectTitle: 'Old audit', sourceGuideline: 'UK',
      sourceItemId: `x-${itemId}`, sourceItemCode: '7.3', sourceItemText: 'Same', findings: '', evidenceCount: 0, answeredAt: '2026-03-01T00:00:00Z', otherSources: 0,
    }) as db.AnswerSuggestion
    vi.mocked(db.fetchAnswerSuggestions).mockResolvedValue([earlier('i2'), earlier('i3')])
    vi.mocked(db.acceptAnswerSuggestions).mockResolvedValue([{ itemId: 'i2', result: 'compliant', notes: '', findings: '', timeSubmitted: '2027-01-02T00:00:00Z' }] as never)
    open()
    await userEvent.click(await screen.findByRole('button', { name: /^From earlier audits/ }))
    await userEvent.click(line('Is there a report button?'))
    await click('Dismiss')
    await waitFor(() => expect(db.dismissAnswerSuggestion).toHaveBeenCalledWith('p1', 'i3', 'x-i3'))
    await userEvent.click(line('Is the birthday asked?'))
    await click('Use answer')
    await waitFor(() => expect(db.acceptAnswerSuggestions).toHaveBeenCalledWith('p1', ['i2']))
  })
})

describe('the top row', () => {
  it('counts the answers and has no scores', async () => {
    open({ rows: [answer('i1', 'compliant')] })
    expect(await screen.findByText('1 of 4 answered')).toBeInTheDocument()
    for (const gone of ['Passing', 'Failing', 'Compliance', 'Your part']) expect(screen.queryByText(gone)).toBeNull()
  })

  it('says how many items are missing on Submit, and opens the first one', async () => {
    open({ rows: [answer('i2', 'compliant')] })
    await opened('Is there an age limit?')
    await userEvent.click(line('Is the birthday asked?'))
    await click('Submit my part')
    expect(screen.getByRole('status', { name: 'Before you submit' })).toHaveTextContent('3 items still need an answer. The first one is open below.')
    await opened('Is there an age limit?')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks to confirm when nothing is missing', async () => {
    open({ rows: ITEMS.map((i) => answer(i.id, 'compliant')) })
    await userEvent.click(await screen.findByRole('button', { name: 'Submit my part' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Your head auditor can already see your answers')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(db.submitForReview).toHaveBeenCalledWith('p1'))
  })

  it.each([
    ['after submitting', { mySubmittedAt: '2027-01-02' }, 'not_submitted'],
    ['once approved', { mySubmittedAt: '2027-01-02' }, 'approved'],
  ])('can be read but not changed %s', async (_when, over, submissionStatus) => {
    vi.mocked(work.fetchWork).mockResolvedValue(part(over))
    open({ submissionStatus, rows: [answer('i1', 'compliant', { findings: 'Seen' })] })
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Submit/ })).toBeNull())
    if (!isOpen('Is there an age limit?')) await userEvent.click(line('Is there an age limit?'))
    expect(findings()).toHaveValue('Seen')
    expect(findings()).toHaveAttribute('readonly')
    for (const name of ['Yes', 'No', 'Flag', 'Add photo']) expect(screen.getByRole('button', { name })).toBeDisabled()
  })

  it('opens and closes the project notes', async () => {
    open({ notes: 'Use the web version.' })
    expect(screen.queryByText('Use the web version.')).toBeNull()
    await click('Project notes')
    expect(screen.getByText('Use the web version.')).toBeInTheDocument()
    expect(screen.getByText('Your head auditor can see your answers as you save them.')).toBeInTheDocument()
    await click('Project notes')
    expect(screen.queryByText('Use the web version.')).toBeNull()
  })

  it('has no Project notes link without notes', async () => {
    open()
    await opened('Is there an age limit?')
    expect(screen.queryByRole('button', { name: 'Project notes' })).toBeNull()
  })
})
