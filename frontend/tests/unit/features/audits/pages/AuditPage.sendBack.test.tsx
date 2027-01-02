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
vi.mock('../../../../../src/features/assignments/api', () => ({ fetchWork: vi.fn(), previewWork: vi.fn(), saveWork: vi.fn() }))
vi.mock('../../../../../src/features/sendBack/api', () => ({ fetchSendBacks: vi.fn(async () => []), sendQuestionsBack: vi.fn() }))

// The store first: lib/db imports the store, so loading the store first gives it the mocked lib/db.
import { useStore } from '../../../../../src/store/useStore'
import * as db from '../../../../../src/lib/db'
import * as work from '../../../../../src/features/assignments/api'
import * as results from '../../../../../src/features/auditorResults/api'
import * as sendApi from '../../../../../src/features/sendBack/api'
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

function open({ as = 'ali', submissionStatus = 'not_submitted', rows = [] as ReturnType<typeof answer>[], resolutions = {}, submissionRemarks = '' } = {}) {
  const byItem: Record<string, unknown[]> = {}
  for (const r of rows) byItem[`p1__${r.checklistItemId}`] = [...(byItem[`p1__${r.checklistItemId}`] ?? []), r]
  useStore.setState({
    currentUserId: as, authToken: 't', isAuthenticated: true, loading: false, users: USERS,
    projects: [{ id: 'p1', name: 'P', platform: 'X', status: 'in_progress', submissionStatus, submissionRemarks, headAuditorId: 'h', guidelineIds: ['g1'], auditorIds: ['h', 'ali', 'mei'], createdAt: '', updatedAt: '' }],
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


const fetchSendBacks = vi.mocked(sendApi.fetchSendBacks)
const sent = (itemId: string, note: string, userId = 'ali') => ({ id: `${itemId}-${userId}`, projectId: 'p1', itemId, userId, sentBy: 'h', note, sentAt: '2027-01-02T10:00:00.000Z', answeredAt: null, answerWhenSent: null as string | null })

describe('questions the head auditor sent back', () => {
  beforeEach(() => fetchSendBacks.mockResolvedValue([]))

  it('tells the auditor and shows the note on the question', async () => {
    fetchSendBacks.mockResolvedValue([sent('i1', 'Check the sign-up page')])
    open({ submissionStatus: 'rejected', rows: [answer('i1', 'ali', 'needs_review')] })
    expect(await screen.findByRole('button', { name: 'Sent back (1)' })).toBeInTheDocument()
    await openItem('Item one')
    expect(screen.getByText('Head auditor, 2 Jan 2027:')).toBeInTheDocument()
    expect(screen.getAllByText('Check the sign-up page')).toHaveLength(1)
  })

  it('keeps every note on the question, answered ones too, newest first', async () => {
    fetchSendBacks.mockResolvedValue([
      { ...sent('i1', 'First look'), id: 'n1', sentAt: '2027-01-01T10:00:00.000Z', answeredAt: '2027-01-01T12:00:00.000Z' },
      { ...sent('i1', 'Second look'), id: 'n2', sentAt: '2027-01-03T10:00:00.000Z' },
    ])
    open({ submissionStatus: 'rejected', rows: [answer('i1', 'ali', 'needs_review')] })
    await openItem('Item one')
    expect(await screen.findByText('Second look')).toBeInTheDocument()
    expect(screen.getByText('First look')).toBeInTheDocument()
    expect(screen.getByText('Answered on 1 Jan 2027')).toBeInTheDocument()
  })

  it('gives the auditor a Sent back tab that lists the questions and goes to one', async () => {
    fetchSendBacks.mockResolvedValue([sent('i2', 'Check the age screen')])
    open({ submissionStatus: 'rejected', rows: [answer('i2', 'ali', 'compliant')] })
    const tab = await screen.findByRole('button', { name: 'Sent back (1)' })
    expect(screen.getByRole('button', { name: 'Checklist' })).toBeInTheDocument()
    await userEvent.click(tab)
    const card = within(screen.getByRole('article'))
    expect(card.getByText('C2 Item two')).toBeInTheDocument()
    expect(card.getByText('Your answer now: Yes')).toBeInTheDocument()
    await userEvent.click(card.getByRole('button', { name: 'Go to the question' }))
    expect(screen.queryByRole('article')).toBeNull()
    expect(await screen.findByText('Item two')).toBeInTheDocument()
  })

  it('shows the auditor no sent-back banner, only the tab', async () => {
    fetchSendBacks.mockResolvedValue([sent('i1', 'Check the sign-up page')])
    open({ submissionStatus: 'rejected' })
    await screen.findByRole('button', { name: 'Sent back (1)' })
    expect(screen.queryByText(/The head auditor sent back/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open the Sent back tab' })).toBeNull()
  })

  it('shows the answer then and now, and that it changed, on the auditor’s tab and note', async () => {
    fetchSendBacks.mockResolvedValue([{ ...sent('i1', 'Check the sign-up page'), answerWhenSent: 'non_compliant' }])
    open({ submissionStatus: 'rejected', rows: [answer('i1', 'ali', 'compliant')] })
    await userEvent.click(await screen.findByRole('button', { name: 'Sent back (1)' }))
    const card = within(screen.getByRole('article'))
    expect(card.getByText('Your answer then: No')).toBeInTheDocument()
    expect(card.getByText('Your answer now: Yes')).toBeInTheDocument()
    expect(card.getByText('Changed since it was sent back. Submit to send it.')).toBeInTheDocument()
    await userEvent.click(card.getByRole('button', { name: 'Go to the question' }))
    expect(await screen.findByText('Your answer then: No')).toBeInTheDocument()
  })

  it('gives an auditor no tab bar when nothing was sent back', async () => {
    open({})
    await screen.findByRole('button', { name: 'Submit my part' })
    expect(screen.queryByRole('button', { name: /^Sent back/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Checklist' })).toBeNull()
  })

  it('gives the head auditor a Sent back tab with every auditor’s questions', async () => {
    fetchWork.mockResolvedValue(headWork({ submissionStatus: 'rejected' }))
    fetchSendBacks.mockResolvedValue([sent('i1', 'one'), sent('i2', 'two', 'mei')])
    open({ as: 'h', submissionStatus: 'rejected', rows: [answer('i1', 'ali', 'compliant')] })
    await userEvent.click(await screen.findByRole('button', { name: 'Sent back (2)' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByText(/^To Ali, /)).toBeInTheDocument()
    expect(screen.getByText(/^To Mei, /)).toBeInTheDocument()
    expect(screen.getByText('Ali’s answer now: Yes')).toBeInTheDocument()
    expect(screen.getByText('Mei’s answer now: none yet')).toBeInTheDocument()
  })

  it('gives the head auditor no Sent back tab when nothing was sent back', async () => {
    fetchWork.mockResolvedValue(headWork({}))
    open({ as: 'h' })
    await screen.findByRole('button', { name: 'Checklist' })
    expect(screen.queryByRole('button', { name: /^Sent back/ })).toBeNull()
  })

  it('goes back to the checklist when the auditor’s Sent back tab has nothing left to show', async () => {
    fetchWork.mockResolvedValue(auditorWork({ divided: false }))
    vi.mocked(db.submitForReview).mockResolvedValue({ movedToReview: false } as never)
    fetchSendBacks.mockResolvedValue([sent('i1', 'Check the sign-up page')])
    open({ submissionStatus: 'rejected', rows: [answer('i1', 'ali', 'compliant'), answer('i2', 'ali', 'compliant')] })
    await userEvent.click(await screen.findByRole('button', { name: 'Sent back (1)' }))
    expect(screen.queryByText('Item two')).toBeNull()
    fetchSendBacks.mockResolvedValue([])
    await userEvent.click(await screen.findByRole('button', { name: /Resubmit for Review/ }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Submit', exact: true }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Sent back/ })).toBeNull())
    expect(await screen.findByText('Item two')).toBeInTheDocument()
  })

  it('has no Flagged shortcut in the header, for the auditor or the head auditor', async () => {
    const { unmount } = open({ rows: [answer('i1', 'ali', 'needs_review')] })
    await screen.findByRole('button', { name: 'Submit my part' })
    expect(screen.queryByRole('button', { name: /\d+ Flagged/ })).toBeNull()
    unmount()
    fetchWork.mockResolvedValue(headWork({}))
    open({ as: 'h', rows: [answer('i1', 'ali', 'needs_review')] })
    await screen.findByRole('button', { name: 'Checklist' })
    expect(screen.queryByRole('button', { name: /\d+ Flagged/ })).toBeNull()
  })

  it('leaves out the rejected banner when the audit opened only because questions came back', async () => {
    fetchSendBacks.mockResolvedValue([sent('i1', 'Check the sign-up page')])
    open({ submissionStatus: 'rejected' })
    await screen.findByRole('button', { name: 'Sent back (1)' })
    expect(screen.queryByText('Submission Rejected')).toBeNull()
  })

  it('still shows the rejected banner for a reject with remarks', async () => {
    fetchSendBacks.mockResolvedValue([sent('i1', 'Check the sign-up page')])
    open({ submissionStatus: 'rejected', submissionRemarks: 'Redo the privacy part' })
    expect(await screen.findByText('Submission Rejected')).toBeInTheDocument()
    expect(screen.getByText('Redo the privacy part')).toBeInTheDocument()
  })

  it('shows no banner or note without open send-backs', async () => {
    open({ submissionStatus: 'rejected', rows: [answer('i1', 'ali', 'compliant')] })
    expect(await screen.findByText('Submission Rejected')).toBeInTheDocument()
    expect(screen.queryByText(/sent back/)).toBeNull()
  })

  it('shows the auditor the final answer of a question they flagged', async () => {
    open({ rows: [answer('i1', 'ali', 'needs_review')], resolutions: { p1__i1: { status: 'partially', resolvedBy: 'h', resolvedAt: '2027-01-02', notes: 'Only the sign-up page checks age' } } })
    await openItem('Item one')
    expect(await screen.findByText(/Resolved by Hana: Partially: Only the sign-up page checks age/)).toBeInTheDocument()
  })

  it('does not show that line to the head auditor', async () => {
    fetchWork.mockResolvedValue(headWork({}))
    open({ as: 'h' })
    await screen.findByRole('heading', { name: 'P' })
    expect(screen.queryByText('Your head auditor can see your answers as you save them.')).toBeNull()
  })

  it('shows the head auditor no sent-back banner, only the tab with the count', async () => {
    fetchWork.mockResolvedValue(headWork({ submissionStatus: 'rejected' }))
    fetchSendBacks.mockResolvedValue([sent('i1', 'one'), sent('i2', 'two', 'mei')])
    open({ as: 'h', submissionStatus: 'rejected' })
    expect(await screen.findByRole('button', { name: 'Sent back (2)' })).toBeInTheDocument()
    expect(screen.queryByText(/sent back, waiting for the auditors/)).toBeNull()
  })
})
