import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const ITEMS = [
  { id: 'i1', guidelineId: 'g1', category: 'Cat', text: 'Item one', severity: 'major', itemCode: 'C1' },
  { id: 'i2', guidelineId: 'g1', category: 'Cat', text: 'Item two', severity: 'major', itemCode: 'C2' },
  { id: 'i3', guidelineId: 'g1', category: 'Other', text: 'Item three', severity: 'major', itemCode: 'C3' },
]
/** The photos the server holds, by item, each with the person whose answer it hangs on. */
let photos: Record<string, { userId: string; images: { url: string; name: string }[] }> = {}

vi.mock('../../../../../src/hooks/useProjectData', () => ({
  useProjectData: () => ({ checklistItems: ITEMS, loading: false, error: null, reload: vi.fn(), responses: {} }),
}))
vi.mock('../../../../../src/lib/db', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/lib/db')>()),
  fetchProjectComplianceSummary: vi.fn(async () => ({})),
  fetchAuditResults: vi.fn(),
  upsertAuditResult: vi.fn(),
  saveAuditFindings: vi.fn(),
  saveEvidenceImages: vi.fn(),
  submitForReview: vi.fn(),
  fetchEvidenceForItems: vi.fn(async (_projectId: string, itemIds: string[]) =>
    itemIds.filter((itemId) => photos[itemId]).map((itemId) => ({ itemId, ...photos[itemId] }))),
  fetchAnswerSuggestions: vi.fn(async () => []),
  fetchSimilarItems: vi.fn(async () => []),
  fillInSameRequirementItems: vi.fn(async () => []),
  fetchProjectReliability: vi.fn(async () => ({ kappa: null, sharedItems: 0, raterPair: null })),
}))
vi.mock('../../../../../src/features/evidence/api', async (orig) => ({
  ...(await orig<typeof import('../../../../../src/features/evidence/api')>()),
  postDecision: vi.fn(),
  getScreenshotUrl: vi.fn(),
  getLatestRun: vi.fn(),
  getSuggestions: vi.fn(),
  getSources: vi.fn(async () => ({ source: null, permission: null })),
}))

// The store first: lib/db imports the store, so loading the store first gives it the mocked lib/db.
import { useStore } from '../../../../../src/store/useStore'
import * as db from '../../../../../src/lib/db'
import * as api from '../../../../../src/features/evidence/api'
import { makeAudit, makeDecision, makeRun, makeSuggestion } from '../../../../../src/features/evidence/testFixtures'
import AuditPage from '../../../../../src/features/audits/pages/AuditPage'

const post = vi.mocked(api.postDecision)
const latest = vi.mocked(api.getLatestRun)
const suggestions = vi.mocked(api.getSuggestions)
const results = vi.mocked(db.fetchAuditResults)
const savePhotos = vi.mocked(db.saveEvidenceImages)

const MARK = 'Filled in by AI · 26 Dec'
const HEAD = { id: 'head', name: 'Hana Head', email: 'h@x', role: 'head_auditor' }
const AUDITOR = { id: 'u1', name: 'Andy', email: 'a@x', role: 'auditor' }
const AI_PHOTO = { url: 'https://x/ai.jpg', name: 'AI evidence' }
const suggestionFor = (itemId: string) => makeSuggestion({ id: `s-${itemId}`, itemId, suggestedResult: 'yes', reason: 'AI reason', quotes: [] })
const markOn = (itemId: string) => makeDecision({ id: `d-${itemId}`, suggestionId: `s-${itemId}`, itemId, userId: null, origin: 'auto_fill' })
/** An answer as the page holds it: the AI's stands in the head auditor's name. */
const filled = (itemId: string) => ({ id: `r-${itemId}`, projectId: 'p1', checklistItemId: itemId, status: 'compliant', notes: '', findings: 'AI reason', auditorId: 'head', updatedAt: '2026-12-26', filledByAi: true })
const own = (itemId: string, status = 'compliant') => ({ id: `r-${itemId}`, projectId: 'p1', checklistItemId: itemId, status, notes: '', findings: 'mine', auditorId: 'u1', updatedAt: '2026-12-26' })
/** The same answer as the server sends it. */
const filledRow = (itemId: string) => ({ resultId: `r-${itemId}`, projectId: 'p1', itemId, userId: 'head', guidelineId: 'g1', result: 'compliant', notes: null, findings: 'AI reason', timeSubmitted: '2026-12-26T10:00:00Z', filledByAi: true })

const ended = makeAudit({ status: 'completed' })
const reply = (itemIds: string[], filledItemIds = itemIds) =>
  ({ run: ended, suggestions: itemIds.map(suggestionFor), decisions: itemIds.map(markOn), filledItemIds }) as never

function mount(answers: Record<string, unknown>[], { me = AUDITOR, submissionStatus = 'not_submitted' } = {}) {
  useStore.setState({
    currentUserId: me.id, authToken: 't', isAuthenticated: true, loading: false,
    users: [AUDITOR, HEAD],
    projects: [{ id: 'p1', name: 'P', platform: 'X', status: 'in_progress', submissionStatus, headAuditorId: 'head', guidelineIds: ['g1'], auditorIds: ['u1'], createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    guidelines: [{ id: 'g1', name: 'G', shortName: 'G', version: '1', description: '', source: '', categories: ['Cat', 'Other'], itemCount: 3, lastUpdated: '' }],
    checklistItems: ITEMS,
    responses: Object.fromEntries(answers.map((a) => [`p1__${a.checklistItemId}`, a])),
    allResponses: Object.fromEntries(answers.map((a) => [`p1__${a.checklistItemId}`, [a]])),
    resolutions: {}, projectItemCounts: {}, complianceMap: {},
  } as never)
  // What the server holds is what the page starts with, unless a test says otherwise.
  if (!results.getMockImplementation()) {
    results.mockResolvedValue(answers.filter((a) => a.filledByAi).map((a) => filledRow(a.checklistItemId as string)) as never)
  }
  return render(<MemoryRouter initialEntries={['/audits/p1']}><Routes><Route path="/audits/:id" element={<AuditPage />} /></Routes></MemoryRouter>)
}
const row = (text = 'Item one') => within(screen.getByText(text).closest('[class*="px-6 py-5"]') as HTMLElement)
/** At most one item is open on the auditor's page. */
async function openItem(text: string) {
  await screen.findByRole('button', { name: new RegExp(text) })
  // The page opens one item itself, which can come just before the click: then the click closed it.
  while (screen.getByRole('button', { name: new RegExp(text) }).getAttribute('aria-expanded') !== 'true') {
    await userEvent.click(screen.getByRole('button', { name: new RegExp(text) }))
  }
}
const findingsBox = () => row().getByPlaceholderText(/Describe what you observed/)
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const rowsOf = (itemId: string) => useStore.getState().allResponses[`p1__${itemId}`]
const png = (name: string) => new File(['x'], name, { type: 'image/png' })
async function attach(container: HTMLElement, name: string) {
  await userEvent.click(row().getByRole('button', { name: 'Add photo' }))
  await userEvent.upload(container.querySelector('input[type="file"]') as HTMLInputElement, png(name))
}

beforeEach(() => {
  photos = {}
  for (const mock of [post, latest, suggestions, results, savePhotos, vi.mocked(db.upsertAuditResult), vi.mocked(db.saveAuditFindings), vi.mocked(db.submitForReview)]) mock.mockReset()
  vi.mocked(db.fetchEvidenceForItems).mockClear()
  vi.mocked(db.fetchSimilarItems).mockResolvedValue([])
  vi.mocked(db.upsertAuditResult).mockResolvedValue([])
  vi.mocked(db.saveAuditFindings).mockResolvedValue(undefined as never)
  savePhotos.mockResolvedValue(undefined as never)
  latest.mockResolvedValue({ run: ended, pages: [] } as never)
  suggestions.mockResolvedValue(reply(['i1']))
})

describe('an answer the AI filled in', () => {
  it('shows as chosen to an auditor without an answer of their own, with its reason and its picture', async () => {
    photos = { i1: { userId: 'head', images: [AI_PHOTO] } }
    mount([filled('i1')])
    await openItem('Item one')
    expect(await row().findByRole('region', { name: 'AI suggestion' })).toBeInTheDocument()
    expect(row().getByText(MARK)).toBeInTheDocument()
    expect(row().getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-pressed', 'true')
    expect(findingsBox()).toHaveValue('AI reason')
    expect(await row().findByRole('img', { name: 'AI evidence' })).toBeInTheDocument()
    await openItem('Item two')
    expect(row('Item two').getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('choosing the same answer keeps it: one answer and one set of pictures', async () => {
    photos = { i1: { userId: 'head', images: [AI_PHOTO] } }
    mount([filled('i1')])
    await openItem('Item one')
    await row().findByRole('img', { name: 'AI evidence' })
    photos = { i1: { userId: 'u1', images: [AI_PHOTO] } }
    const kept = makeDecision({ suggestionId: 's-i1', itemId: 'i1' })
    post.mockResolvedValue({ decision: kept, answer: { itemId: 'i1', status: 'compliant', findings: 'AI reason', evidenceImages: [AI_PHOTO] } } as never)
    suggestions.mockResolvedValue({ run: ended, suggestions: [suggestionFor('i1')], decisions: [kept], filledItemIds: ['i1'] } as never)
    await userEvent.click(row().getByRole('button', { name: 'Yes' }))
    expect(await row().findByText('Matches your answer')).toBeInTheDocument()
    expect(row().queryByText(MARK)).toBeNull()
    expect(rowsOf('i1')).toHaveLength(1)
    expect(rowsOf('i1')[0].auditorId).toBe('u1')
    expect(row().getAllByRole('img', { name: 'AI evidence' })).toHaveLength(1)
  })

  it('choosing another answer takes the AI\'s reason and pictures away', async () => {
    photos = { i1: { userId: 'head', images: [AI_PHOTO] } }
    mount([filled('i1')])
    await openItem('Item one')
    await row().findByRole('img', { name: 'AI evidence' })
    photos = {}
    post.mockResolvedValue({ decision: makeDecision({ suggestionId: 's-i1', itemId: 'i1', decision: 'overridden', finalResult: 'non_compliant' }), answer: { itemId: 'i1', status: 'non_compliant', findings: null, evidenceImages: [] } } as never)
    await userEvent.click(row().getByRole('button', { name: 'No' }))
    await waitFor(() => expect(row().getByRole('button', { name: 'No' })).toHaveAttribute('aria-pressed', 'true'))
    expect(findingsBox()).toHaveValue('')
    await waitFor(() => expect(row().queryByRole('img', { name: 'AI evidence' })).toBeNull())
  })

  it('a finding typed first makes it the auditor\'s', async () => {
    mount([filled('i1')])
    await openItem('Item one')
    await userEvent.type(findingsBox(), ' And more.')
    fireEvent.blur(findingsBox())
    await waitFor(() => expect(db.saveAuditFindings).toHaveBeenCalledWith('p1', 'i1', 'u1', 'AI reason And more.'))
    await waitFor(() => expect(row().queryByText(MARK)).toBeNull())
    expect(findingsBox()).toHaveValue('AI reason And more.')
  })

  it('clicking into the box and out again, or emptying it, saves nothing', async () => {
    mount([filled('i1')])
    await openItem('Item one')
    await row().findByText(MARK)
    fireEvent.focus(findingsBox())
    fireEvent.blur(findingsBox())
    fireEvent.change(findingsBox(), { target: { value: '' } })
    fireEvent.blur(findingsBox())
    await settle()
    expect(db.saveAuditFindings).not.toHaveBeenCalled()
    expect(db.upsertAuditResult).not.toHaveBeenCalled()
    expect(findingsBox()).toHaveValue('AI reason')
    expect(row().getByText(MARK)).toBeInTheDocument()
  })

  it('a first and a second photo leave the AI\'s pictures there', async () => {
    photos = { i1: { userId: 'head', images: [AI_PHOTO] } }
    const { container } = mount([filled('i1')])
    await openItem('Item one')
    await row().findByRole('img', { name: 'AI evidence' })
    await attach(container, 'one.png')
    await waitFor(() => expect(savePhotos).toHaveBeenCalledTimes(1))
    expect(savePhotos.mock.calls[0][3].map((i) => i.name)).toEqual(['AI evidence', 'one.png'])
    await waitFor(() => expect(rowsOf('i1')[0].auditorId).toBe('u1'))
    expect(row().queryByText(MARK)).toBeNull()
    await attach(container, 'two.png')
    await waitFor(() => expect(savePhotos).toHaveBeenCalledTimes(2))
    expect(savePhotos.mock.calls[1][3].map((i) => i.name)).toEqual(['AI evidence', 'one.png', 'two.png'])
    expect(row().getAllByRole('img').map((i) => i.getAttribute('alt'))).toEqual(['AI evidence', 'one.png', 'two.png'])
  })

  it('a photo that cannot be saved leaves it the AI\'s', async () => {
    photos = { i1: { userId: 'head', images: [AI_PHOTO] } }
    savePhotos.mockRejectedValue(new Error('offline'))
    const { container } = mount([filled('i1')])
    await openItem('Item one')
    await row().findByRole('img', { name: 'AI evidence' })
    await attach(container, 'one.png')
    expect(await screen.findByText('offline')).toBeInTheDocument()
    expect(rowsOf('i1')).toEqual([filled('i1')])
    expect(row().getAllByRole('img').map((i) => i.getAttribute('alt'))).toEqual(['AI evidence'])
  })
})

describe('while the audit runs', () => {
  it('answers appear with their picture, without a reload and without touching the text being typed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      latest.mockResolvedValue({ run: makeAudit({ status: 'assessing', categoriesDone: 0 }), pages: [] } as never)
      suggestions.mockResolvedValue(reply([]))
      results.mockResolvedValue([] as never)
      mount([own('i1')])
      await openItem('Item one')
      await waitFor(() => expect(suggestions).toHaveBeenCalled())
      fireEvent.change(findingsBox(), { target: { value: 'I am still typing' } })
      expect(screen.getByRole('button', { name: /Item two/ })).not.toHaveTextContent('Yes')

      photos = { i2: { userId: 'head', images: [AI_PHOTO] } }
      latest.mockResolvedValue({ run: makeAudit({ status: 'assessing', categoriesDone: 1 }, { answered: 1, filled: 1 }), pages: [] } as never)
      suggestions.mockResolvedValue(reply(['i2']))
      results.mockResolvedValue([filledRow('i2')] as never)
      await act(async () => { await vi.advanceTimersByTimeAsync(3500) })
      await waitFor(() => expect(screen.getByRole('button', { name: /Item two/ })).toHaveTextContent('Yes'))
      expect(findingsBox()).toHaveValue('I am still typing')
      fireEvent.click(screen.getByRole('button', { name: /Item two/ }))
      expect(row('Item two').getByText(MARK)).toBeInTheDocument()
      expect(await row('Item two').findByRole('img', { name: 'AI evidence' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Item one/ }))
      expect(findingsBox()).toHaveValue('I am still typing')
      expect(rowsOf('i1')[0].auditorId).toBe('u1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads the answers again only for a whole-checklist audit', async () => {
    latest.mockResolvedValue({ run: makeRun({ status: 'completed' }), pages: [] } as never)
    mount([filled('i1')])
    await openItem('Item one')
    await screen.findByRole('region', { name: 'AI suggestion' })
    await settle()
    expect(results).not.toHaveBeenCalled()
  })

  it('a failed reload leaves the answers as they are', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    results.mockRejectedValue(new Error('down'))
    mount([filled('i1')])
    await openItem('Item one')
    await waitFor(() => expect(results).toHaveBeenCalled())
    await settle()
    expect(row().getByText(MARK)).toBeInTheDocument()
    expect(quiet).toHaveBeenCalled()
    quiet.mockRestore()
  })
})

describe('finding and submitting them', () => {
  const FILTER = /^Filled in by AI/

  it('the filter counts and lists those nobody has kept or changed, in every section', async () => {
    suggestions.mockResolvedValue(reply(['i1', 'i3'], ['i1', 'i2', 'i3']))
    mount([filled('i1'), own('i2'), filled('i3')])
    const filter = await screen.findByRole('button', { name: 'Filled in by AI 2' })
    await userEvent.click(filter)
    expect(filter).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Item one')).toBeInTheDocument()
    expect(screen.getByText('Item three')).toBeInTheDocument()
    expect(screen.queryByText('Item two')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(screen.getByText('Item two')).toBeInTheDocument()
  })

  it('stays there after the last one is kept, and says so once the auditor leaves the item', async () => {
    post.mockResolvedValue({ decision: makeDecision({ suggestionId: 's-i1', itemId: 'i1' }), answer: { itemId: 'i1', status: 'compliant', findings: 'AI reason', evidenceImages: [] } } as never)
    mount([filled('i1')])
    await userEvent.click(await screen.findByRole('button', { name: 'Filled in by AI 1' }))
    await openItem('Item one')
    await userEvent.click(row().getByRole('button', { name: 'Yes' }))
    expect(await screen.findByRole('button', { name: 'Filled in by AI 0' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: /Item one/ }))
    expect(screen.getByText('No items here any more.')).toBeInTheDocument()
  })

  it('has no filter when the AI filled in nothing', async () => {
    suggestions.mockResolvedValue(reply([]))
    mount([own('i1')])
    await settle()
    expect(screen.queryByRole('button', { name: FILTER })).toBeNull()
  })

  it('the submit box says how many nobody has looked at, and still submits', async () => {
    suggestions.mockResolvedValue(reply(['i1', 'i2'], ['i1', 'i2']))
    mount([own('i1'), filled('i2'), own('i3')])
    await openItem('Item two')
    await row('Item two').findByText(MARK)
    await userEvent.click(screen.getByRole('button', { name: /Submit for review/i }))
    const box = within(await screen.findByRole('dialog'))
    expect(box.getByText('2 filled in by AI, 1 nobody has looked at yet')).toBeInTheDocument()
    await userEvent.click(box.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(db.submitForReview).toHaveBeenCalled())
  })

  it('the submit box says nothing about the AI when it filled in nothing', async () => {
    suggestions.mockResolvedValue(reply([]))
    mount([own('i1'), own('i2'), own('i3')])
    await settle()
    await userEvent.click(screen.getByRole('button', { name: /Submit for review/i }))
    expect(within(await screen.findByRole('dialog')).queryByText(/filled in by AI/)).toBeNull()
  })
})

describe('linked to an item the auditor answers', () => {
  it('stays the AI\'s: the auditor\'s answer is not shown on it', async () => {
    const linked = { guidelineName: 'G', itemCode: 'C', text: 'T' }
    vi.mocked(db.fetchSimilarItems).mockResolvedValue([{ mappingId: 'm', relation: 'equivalent', projectItemIdA: 'i1', projectItemIdB: 'i2', itemA: linked, itemB: linked }] as never)
    suggestions.mockResolvedValue(reply(['i2']))
    mount([own('i1'), filled('i2'), own('i3')])
    await openItem('Item two')
    await row('Item two').findByText(MARK)
    await openItem('Item one')
    expect(await row().findByText(/Same requirement|Linked/i)).toBeInTheDocument()
    vi.mocked(db.upsertAuditResult).mockReturnValue(new Promise(() => {})) // the save is still on its way
    await userEvent.click(row().getByRole('button', { name: 'No' }))
    await waitFor(() => expect(rowsOf('i1')[0].status).toBe('non_compliant'))
    expect(rowsOf('i2')).toEqual([expect.objectContaining({ status: 'compliant', filledByAi: true })])
  })
})

describe('for the head auditor', () => {
  it('is no longer marked once the head auditor has settled the item', async () => {
    mount([filled('i1')], { me: HEAD })
    act(() => useStore.setState({ resolutions: { p1__i1: { status: 'compliant', resolvedBy: 'head', notes: '' } } } as never))
    await settle()
    expect(row().queryByText(MARK)).toBeNull()
  })

  it('carries the mark once, without the AI card', async () => {
    mount([filled('i1')], { me: HEAD })
    expect(await screen.findByText(/^Filled in by AI ·/)).toBeInTheDocument()
    // Nothing on the head auditor's page says that the suggestions have loaded, so wait for the load itself.
    await waitFor(() => expect(suggestions).toHaveBeenCalled())
    await act(async () => { await suggestions.mock.results[0].value; await new Promise((done) => setTimeout(done, 0)) })
    expect(screen.queryByRole('region', { name: 'AI suggestion' })).toBeNull()
    expect(screen.getAllByText(/^Filled in by AI ·/)).toHaveLength(1)
    expect(row().queryByText('Manual')).toBeNull()
  })

  it('is marked as the AI\'s, with nobody\'s name beside it and nothing to press', async () => {
    mount([filled('i1')], { me: HEAD })
    expect((await row().findAllByText(MARK)).length).toBeGreaterThan(0)
    expect(row().queryByText(/Hana Head|You:/)).toBeNull()
    expect(row().queryByRole('button', { name: /Keep|Change/ })).toBeNull()
  })

  it('stays the AI\'s beside an auditor\'s answer that came at the same moment', async () => {
    mount([filled('i1')], { me: HEAD })
    act(() => useStore.setState({ allResponses: { p1__i1: [filled('i1'), own('i1', 'non_compliant')] } } as never))
    expect(await row().findByText('Filled in by AI: Yes')).toBeInTheDocument()
    expect(row().queryByText(/Hana Head|You:/)).toBeNull()
  })
})
