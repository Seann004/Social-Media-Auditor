import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/auditorResults/api', () => ({ fetchAuditorResults: vi.fn() }))
vi.mock('../../../../../src/features/sendBack/api', () => ({ fetchSendBacks: vi.fn(), sendQuestionsBack: vi.fn() }))
vi.mock('../../../../../src/lib/db', () => ({ fetchEvidenceForItems: vi.fn() }))
import * as api from '../../../../../src/features/auditorResults/api'
import * as sendApi from '../../../../../src/features/sendBack/api'
import * as db from '../../../../../src/lib/db'
import ResultsTab from '../../../../../src/features/auditorResults/components/ResultsTab'
import type { AuditorSummary } from '../../../../../src/features/auditorResults/types'
import type { SendBackRow } from '../../../../../src/features/sendBack/types'
import type { AuditResponse, Guideline } from '../../../../../src/types'

const fetchResults = vi.mocked(api.fetchAuditorResults)
const fetchSendBacks = vi.mocked(sendApi.fetchSendBacks)
const sendBack = vi.mocked(sendApi.sendQuestionsBack)

const summary = (userId: string, name: string, over: Partial<AuditorSummary> = {}): AuditorSummary => ({
  userId, name, onProject: true, assigned: 2, done: 2, compliant: 1, partially: 0, nonCompliant: 0, notApplicable: 0, flagged: 1, score: 100, kappa: null, sharedItems: 0, status: 'submitted', ...over,
})
const item = (id: string) => ({ id, guidelineId: 'g1', category: 'Privacy', text: `Text of ${id}`, severity: 'major' as const, itemCode: id.toUpperCase() })
const ITEMS = [item('a1'), item('a2')]
const answer = (itemId: string, auditorId: string, status: AuditResponse['status']): AuditResponse => ({
  id: `${itemId}-${auditorId}`, projectId: 'p1', checklistItemId: itemId, status, notes: '', auditorId, updatedAt: '2027-01-01',
})
const ANSWERS = { p1__a1: [answer('a1', 'ali', 'needs_review')], p1__a2: [answer('a2', 'ali', 'compliant')] }
const row = (itemId: string, note: string, answeredAt: string | null = null): SendBackRow => ({
  id: `${itemId}-${note}`, projectId: 'p1', itemId, userId: 'ali', sentBy: 'head', note, sentAt: '2027-01-02T10:00:00.000Z', answeredAt,
})

const open = async () => {
  render(<ResultsTab projectId="p1" items={ITEMS} answers={ANSWERS} finalAnswers={{}} divided assignments={[{ itemId: 'a1', userId: 'ali' }, { itemId: 'a2', userId: 'ali' }]}
    guidelines={[{ id: 'g1', name: 'Children Code' }] as Guideline[]} onViewPicture={vi.fn()}
    groupStatusOf={(itemId) => (itemId === 'a1' ? 'needs_review' : 'compliant')} decisionOf={() => undefined} isApproved={false} onResolve={vi.fn()} />)
  await waitFor(() => expect(screen.queryByText('Loading the results…')).toBeNull())
}
const needsAnswer = () => within(screen.getByRole('region', { name: /Needs your final answer/ }))

async function mark(note: string): Promise<void> {
  await userEvent.click(needsAnswer().getByRole('button', { name: 'Send back to the auditor' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Note for the auditor' }), note)
  await userEvent.click(screen.getByRole('button', { name: 'Add to send-back' }))
}

beforeEach(() => {
  vi.resetAllMocks()
  fetchResults.mockResolvedValue({ auditors: [summary('ali', 'Ali')], filledByAi: 0 })
  fetchSendBacks.mockResolvedValue([])
  vi.mocked(db.fetchEvidenceForItems).mockResolvedValue([])
})

describe('sending questions back from the Results tab', () => {
  it('marks a question that needs a final answer, and sends it back with its note', async () => {
    await open()
    await mark('Check the sign-up page')
    expect(needsAnswer().getByText('Will be sent back: Check the sign-up page')).toBeInTheDocument()
    sendBack.mockResolvedValue({ sentTo: ['ali'], count: 1 })
    fetchSendBacks.mockResolvedValue([row('a1', 'Check the sign-up page')])
    fetchResults.mockResolvedValue({ auditors: [summary('ali', 'Ali', { status: 'in_progress' })], filledByAi: 0 })
    await userEvent.click(screen.getByRole('button', { name: 'Send back 1 question' }))
    expect(sendBack).toHaveBeenCalledWith('p1', [{ itemId: 'a1', note: 'Check the sign-up page' }])
    expect(await screen.findByText('Sent back: 1 question')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Send back 1 question/ })).toBeNull()
  })

  it('counts a question sent back twice once in the auditors table', async () => {
    fetchSendBacks.mockResolvedValue([row('a1', 'first'), row('a1', 'second')])
    fetchResults.mockResolvedValue({ auditors: [summary('ali', 'Ali', { status: 'in_progress' })], filledByAi: 0 })
    await open()
    expect(await screen.findByText('Sent back: 1 question')).toBeInTheDocument()
  })

  it('no longer lists the questions sent back; they are in the Sent back tab', async () => {
    fetchSendBacks.mockResolvedValue([row('a1', 'Check the sign-up page')])
    fetchResults.mockResolvedValue({ auditors: [summary('ali', 'Ali', { status: 'in_progress' })], filledByAi: 0 })
    await open()
    expect(await screen.findByText('Sent back: 1 question')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /^Sent back/ })).toBeNull()
    expect(screen.queryByText(/To Ali on 2 Jan 2027/)).toBeNull()
  })

  it('tells the page once questions were sent back, so its banner can update', async () => {
    const onSent = vi.fn()
    render(<ResultsTab projectId="p1" items={ITEMS} answers={ANSWERS} finalAnswers={{}} divided assignments={[{ itemId: 'a1', userId: 'ali' }, { itemId: 'a2', userId: 'ali' }]}
      guidelines={[{ id: 'g1', name: 'Children Code' }] as Guideline[]} onViewPicture={vi.fn()} onSent={onSent}
      groupStatusOf={(itemId) => (itemId === 'a1' ? 'needs_review' : 'compliant')} decisionOf={() => undefined} isApproved={false} onResolve={vi.fn()} />)
    await waitFor(() => expect(screen.queryByText('Loading the results…')).toBeNull())
    await mark('Check the sign-up page')
    sendBack.mockResolvedValue({ sentTo: ['ali'], count: 1 })
    await userEvent.click(screen.getByRole('button', { name: 'Send back 1 question' }))
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1))
  })

  it('keeps the marks and shows the message when the send is refused', async () => {
    await open()
    await mark('Check the sign-up page')
    sendBack.mockRejectedValue(new Error("Ali hasn't submitted their part yet."))
    await userEvent.click(screen.getByRole('button', { name: 'Send back 1 question' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Ali hasn't submitted their part yet.")
    expect(screen.getByRole('button', { name: 'Send back 1 question' })).toBeEnabled()
  })

  it('sends back a question from an auditor’s answers, also while they are still working', async () => {
    fetchResults.mockResolvedValue({ auditors: [summary('ali', 'Ali', { status: 'in_progress', score: null })], filledByAi: 0 })
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Ali' }))
    const a2 = within(screen.getByRole('article', { name: 'A2' }))
    await userEvent.click(a2.getByRole('button', { name: 'Send back to the auditor' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Note for the auditor' }), 'Which screen was this?')
    await userEvent.click(screen.getByRole('button', { name: 'Add to send-back' }))
    sendBack.mockResolvedValue({ sentTo: ['ali'], count: 1 })
    await userEvent.click(screen.getByRole('button', { name: 'Send back 1 question' }))
    expect(sendBack).toHaveBeenCalledWith('p1', [{ itemId: 'a2', note: 'Which screen was this?' }])
  })

  it('still keeps the final-answer list waiting while the auditor is working', async () => {
    fetchResults.mockResolvedValue({ auditors: [summary('ali', 'Ali', { status: 'in_progress', score: null })], filledByAi: 0 })
    await open()
    expect(screen.queryByRole('region', { name: /Needs your final answer/ })).toBeNull()
  })

  it('offers no send-back once the audit is approved', async () => {
    render(<ResultsTab projectId="p1" items={ITEMS} answers={ANSWERS} finalAnswers={{}} divided={false} assignments={[]}
      guidelines={[]} onViewPicture={vi.fn()} groupStatusOf={() => 'needs_review'} decisionOf={() => undefined} isApproved onResolve={vi.fn()} />)
    await waitFor(() => expect(screen.queryByText('Loading the results…')).toBeNull())
    expect(screen.queryByRole('button', { name: 'Send back to the auditor' })).toBeNull()
  })

  it('shows an auditor whose questions came back as sent back', async () => {
    fetchResults.mockResolvedValue({ auditors: [summary('ali', 'Ali', { status: 'in_progress', score: 80 })], filledByAi: 0 })
    fetchSendBacks.mockResolvedValue([row('a1', 'one'), row('a2', 'two'), row('a2', 'old', '2027-01-01T00:00:00.000Z')])
    await open()
    const ali = screen.getByRole('button', { name: 'Ali' }).closest('tr') as HTMLElement
    expect(await within(ali).findByText('Sent back: 2 questions')).toBeInTheDocument()
    expect(ali).toHaveTextContent('2/2')
  })
})
