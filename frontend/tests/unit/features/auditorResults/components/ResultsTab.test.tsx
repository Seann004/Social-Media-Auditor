import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../src/features/auditorResults/api', () => ({ fetchAuditorResults: vi.fn() }))
vi.mock('../../../../../src/lib/db', () => ({ fetchEvidenceForItems: vi.fn() }))
import * as api from '../../../../../src/features/auditorResults/api'
import * as db from '../../../../../src/lib/db'
import ResultsTab from '../../../../../src/features/auditorResults/components/ResultsTab'
import type { AuditorSummary } from '../../../../../src/features/auditorResults/types'
import type { AuditResponse, Guideline } from '../../../../../src/types'

const fetchResults = vi.mocked(api.fetchAuditorResults)
const fetchEvidence = vi.mocked(db.fetchEvidenceForItems)

const summary = (userId: string, name: string, over: Partial<AuditorSummary> = {}): AuditorSummary => ({
  userId, name, onProject: true, assigned: 3, done: 3, compliant: 1, partially: 1, nonCompliant: 1, notApplicable: 0, flagged: 0, score: 50, kappa: null, sharedItems: 0, status: 'in_progress', ...over,
})
const ALI = summary('ali', 'Ali', { assigned: 6, done: 6, compliant: 3, notApplicable: 1, score: 70, kappa: 0.62, sharedItems: 5, status: 'submitted' })
const MEI = summary('mei', 'Mei', { assigned: 2, done: 0, compliant: 0, partially: 0, nonCompliant: 0, score: null, status: 'not_started' })
const SARA = summary('sara', 'Sara', { onProject: false, assigned: 0, done: 1 })

const item = (id: string, category: string, guidelineId = 'g1') => ({ id, guidelineId, category, text: `Text of ${id}`, severity: 'major' as const, itemCode: id.toUpperCase() })
const ITEMS = [item('a1', 'Privacy'), item('a2', 'Privacy'), item('b1', 'Safety'), item('c1', 'Age', 'g2')]
const answer = (itemId: string, auditorId: string, status: AuditResponse['status'], over: Partial<AuditResponse> = {}): AuditResponse => ({
  id: `${itemId}-${auditorId}`, projectId: 'p1', checklistItemId: itemId, status, notes: '', auditorId, updatedAt: '2027-01-01', ...over,
})
const ANSWERS = {
  p1__a1: [answer('a1', 'ali', 'compliant', { findings: 'Found it in settings', notes: 'See page 2' }), answer('a1', 'mei', 'non_compliant')],
  p1__b1: [answer('b1', 'ali', 'non_compliant')],
  p1__c1: [answer('c1', 'sara', 'partially', { findings: 'From before', notCounted: true })],
}
const GUIDELINES = [{ id: 'g1', name: 'Children Code' }, { id: 'g2', name: 'Age Act' }] as Guideline[]
const assignments = [...['a1', 'a2', 'b1', 'c1'].map((itemId) => ({ itemId, userId: 'ali' })), { itemId: 'a1', userId: 'mei' }]
const onViewPicture = vi.fn()

const open = async (over: Partial<Parameters<typeof ResultsTab>[0]> = {}) => {
  render(<ResultsTab projectId="p1" items={ITEMS} answers={ANSWERS} finalAnswers={{ p1__a1: { status: 'partially', resolvedBy: 'h', resolvedAt: '2027-01-02', notes: 'Half of it' } }}
    divided assignments={assignments} guidelines={GUIDELINES} onViewPicture={onViewPicture} {...over} />)
  await waitFor(() => expect(screen.queryByText('Loading the results…')).toBeNull())
}
const row = (name: string) => screen.getByRole('button', { name }).closest('tr') as HTMLElement
const openAuditor = async (name: string) => { await userEvent.click(screen.getByRole('button', { name })) }
const card = (code: string) => within(screen.getByRole('article', { name: code }))

beforeEach(() => {
  vi.resetAllMocks()
  fetchResults.mockResolvedValue({ auditors: [ALI, MEI, SARA], filledByAi: 0 })
  fetchEvidence.mockResolvedValue([])
})

describe('the Results tab', () => {
  it('shows the figures of each auditor', async () => {
    await open()
    expect(row('Ali')).toHaveTextContent('6/6')
    expect(row('Ali')).toHaveTextContent('70%')
    expect(row('Ali')).toHaveTextContent('0.62')
    expect(row('Ali')).toHaveTextContent('Submitted')
  })

  it('says n/a without a score or shared items', async () => {
    await open()
    expect(row('Mei')).toHaveTextContent('0/2')
    expect(within(row('Mei')).getAllByText('n/a')).toHaveLength(2)
    expect(row('Mei')).toHaveTextContent('Not started')
  })

  it('lists someone who was removed apart, with their answers', async () => {
    await open()
    expect(within(screen.getByRole('region', { name: 'No longer on this project' })).getByRole('button', { name: 'Sara' })).toBeInTheDocument()
    await openAuditor('Sara')
    expect(card('C1').getByText('From before')).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'A1' })).toBeNull()
  })

  it('gives old answers of the AI a line of their own, only when there are any', async () => {
    await open()
    expect(screen.queryByText(/filled in by the AI/)).toBeNull()
    fetchResults.mockResolvedValue({ auditors: [ALI], filledByAi: 2 })
    await open()
    expect(screen.getByText(/2 answers were filled in by the AI/)).toBeInTheDocument()
  })

  it('opens an auditor: answers, findings, notes and pictures by section', async () => {
    fetchEvidence.mockResolvedValue([
      { itemId: 'a1', userId: 'ali', images: [{ url: 'https://x/ali.png', name: 'Ali shot' }] },
      { itemId: 'a1', userId: 'mei', images: [{ url: 'https://x/mei.png', name: 'Mei shot' }] },
    ])
    await open()
    await openAuditor('Ali')
    expect(card('A1').getByText('Found it in settings')).toBeInTheDocument()
    expect(card('A1').getByText('See page 2')).toBeInTheDocument()
    await userEvent.click(await card('A1').findByRole('button', { name: 'View Ali shot full size' }))
    expect(onViewPicture).toHaveBeenCalledWith({ url: 'https://x/ali.png', name: 'Ali shot' })
    expect(screen.queryByRole('button', { name: /Mei shot/ })).toBeNull()
    // Pictures are read for the open section only.
    expect(fetchEvidence.mock.calls).toEqual([['p1', ['a1', 'a2']]])
    expect(screen.queryByRole('article', { name: 'B1' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Safety/ }))
    expect(card('B1').getByText('Non-Compliant')).toBeInTheDocument()
  })

  it('shows the other answers and the final answer of a shared item', async () => {
    await open()
    await openAuditor('Ali')
    expect(card('A1').getByText(/Mei: Non-Compliant/)).toBeInTheDocument()
    expect(card('A1').getByText(/Final answer: Partially Compliant/)).toHaveTextContent('Half of it')
  })

  it('reads well for an item without an answer, findings or notes', async () => {
    await open()
    await openAuditor('Ali')
    expect(card('A2').getByText('Not answered yet')).toBeInTheDocument()
    expect(card('A2').queryByText('Findings')).toBeNull()
  })

  it('filters by guideline and by answer, and says when nothing matches', async () => {
    await open()
    await openAuditor('Ali')
    await userEvent.selectOptions(screen.getByLabelText('Guideline'), 'Age Act')
    expect(screen.queryByRole('button', { name: /Privacy/ })).toBeNull()
    expect(screen.getByRole('article', { name: 'C1' })).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Answer'), 'Compliant')
    expect(screen.getByText('No items match these filters.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show all items' }))
    expect(screen.getByRole('article', { name: 'A1' })).toBeInTheDocument()
  })

  it('counts every item for everyone in a project that is not divided', async () => {
    await open({ divided: false, assignments: [] })
    await openAuditor('Mei')
    expect(screen.getAllByRole('article').length).toBe(2)
  })

  it('has nothing to edit', async () => {
    await open()
    await openAuditor('Ali')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'All auditors' }))
    expect(row('Ali')).toBeInTheDocument()
  })

  it('says when there are no auditors', async () => {
    fetchResults.mockResolvedValue({ auditors: [], filledByAi: 0 })
    await open()
    expect(screen.getByText('No auditors on this project yet')).toBeInTheDocument()
  })

  it('says that the results could not be read, and tries again', async () => {
    fetchResults.mockRejectedValueOnce(new Error('The server broke.'))
    await open()
    expect(screen.getByRole('alert')).toHaveTextContent('The server broke.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Ali' })).toBeInTheDocument()
  })

  it('says when the pictures could not be read', async () => {
    fetchEvidence.mockRejectedValue(new Error('down'))
    await open()
    await openAuditor('Ali')
    expect(await screen.findByText("The pictures of this section couldn't be loaded.")).toBeInTheDocument()
  })
})
