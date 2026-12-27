import { forwardRef, useImperativeHandle } from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinedUpHandle, LinedUpPaneProps } from '../../../../../src/features/guidelineTracking/components/LinedUpPane'
import type { PdfPaneHandle, PdfPaneProps } from '../../../../../src/features/guidelineTracking/components/PdfPane'

const shown = vi.fn()
// Drawing a PDF needs a real browser: the end-to-end test does that. Here a pane says what it was told.
vi.mock('../../../../../src/features/guidelineTracking/components/PdfPane', () => ({
  default: forwardRef<PdfPaneHandle, PdfPaneProps>(function FakePane({ label, zoom, marks, selectedId, onSelect, onPlace }, ref) {
    useImperativeHandle(ref, () => ({ show: (place: number) => shown(label, place) }))
    return (
      <div aria-label={label} role="group" data-zoom={zoom} data-selected={selectedId ?? ''}>
        {[...marks.values()].flat().map((m) => <button key={m.changeId} type="button" onClick={() => onSelect?.(m.changeId)}>mark {m.changeId}</button>)}
        <button type="button" onClick={() => onPlace?.(0.5)}>scroll</button>
      </div>
    )
  }),
}))
const linedUp = vi.fn()
// The lined-up view says what it was told too. Its own tests draw rows from a fake document.
vi.mock('../../../../../src/features/guidelineTracking/components/LinedUpPane', () => ({
  default: forwardRef<LinedUpHandle, LinedUpPaneProps>(function FakeLinedUp({ zoom, marks, selectedId, onSelect, side }, ref) {
    useImperativeHandle(ref, () => ({ show: (changeId: number) => linedUp(changeId) }))
    const ids = [...new Set([...marks.before.values(), ...marks.after.values()].flat().map((m) => m.changeId))]
    return (
      <div aria-label="Lined up" role="group" data-zoom={zoom} data-side={side} data-selected={selectedId ?? ''}>
        {ids.map((id) => <button key={id} type="button" onClick={() => onSelect(id)}>lined mark {id}</button>)}
      </div>
    )
  }),
}))
vi.mock('../../../../../src/features/guidelineTracking/pdfFile', () => ({
  loadPdf: vi.fn().mockImplementation(async () => ({ document: {}, sizes: [{ width: 1, height: 1 }, { width: 1, height: 1 }], close: () => {} })),
}))
vi.mock('../../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/features/guidelineTracking/api')>()),
  fetchTracking: vi.fn(),
  compareVersions: vi.fn(),
  fetchVersionFile: vi.fn(),
  explainChanges: vi.fn(),
  suggestUpdates: vi.fn(),
  fetchUpdates: vi.fn(),
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import ComparePage from '../../../../../src/features/guidelineTracking/pages/ComparePage'
import { useStore } from '../../../../../src/store/useStore'
import type { Change } from '../../../../../src/features/guidelineTracking/types'
import { comparison, state, update, version } from '../sample'

const api = vi.mocked(trackingApi)

function Address() {
  const { pathname, search, state: passed } = useLocation()
  return <p data-testid="address">{pathname + search}{passed ? JSON.stringify(passed) : ''}</p>
}

function open(search = '?from=v1&to=v2', role = 'head_auditor') {
  useStore.setState({ guidelines: [{ id: 'G1', name: 'Children Code' }], currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role, initials: 'U', color: '' }] } as never)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={[`/guidelines/G1/compare${search}`]}>
      <Address />
      <Routes><Route path="/guidelines/:id/compare" element={<ComparePage />} /><Route path="*" element={null} /></Routes>
    </MemoryRouter>,
  )
  return user
}

const before = () => screen.findByRole('group', { name: 'Version 1' })
const after = () => screen.findByRole('group', { name: 'Version 2' })
const LISTS = ['Not checked yet', 'Rule changes', 'Wording changes']
/** Every change button of the open tab, in the order shown: the ones not checked yet first. */
const changes = async () => {
  const panel = await screen.findByRole('tabpanel')
  return within(panel).getAllByRole('list').filter((list) => LISTS.includes(list.getAttribute('aria-label') ?? '')).flatMap((list) => within(list).getAllByRole('button'))
}
const position = () => screen.getByTestId('position').textContent
const tab = (name: string | RegExp) => screen.findByRole('tab', { name })

/** A change that does not touch what the rule asks. */
const clearer: Change = {
  id: 4, type: 'modified', clause: '2.3',
  parts: [{ op: 'same', text: 'Reports are easy to' }, { op: 'removed', text: 'find.' }, { op: 'added', text: 'reach.' }],
  before: { page: 2, text: 'Reports are easy to find.', rects: [{ page: 2, x: 0.1, y: 0.8, w: 0.3, h: 0.02, strong: true }] },
  after: { page: 2, text: 'Reports are easy to reach.', rects: [{ page: 2, x: 0.1, y: 0.8, w: 0.3, h: 0.02, strong: true }] },
  meaning: { direction: 'same', reason: 'Only clearer.', by: 'ai' },
  editKey: null,
}
const withWording = () => comparison({ changes: [...comparison().changes, clearer] })

/** The same renamed term in another sentence: one edit made in many places. */
const renamed = (id: number, page: number): Change => {
  const at = (text: string) => ({ page, text, rects: [{ page, x: 0.1, y: 0.3, w: 0.3, h: 0.02, strong: true }] })
  return {
    id, type: 'modified', clause: null,
    parts: [{ op: 'same', text: 'Avoid' }, { op: 'removed', text: 'dark' }, { op: 'added', text: 'deceptive design' }, { op: 'same', text: `patterns ${id}.` }],
    before: at(`Avoid dark patterns ${id}.`), after: at(`Avoid deceptive design patterns ${id}.`),
    meaning: { direction: 'same', reason: 'The same edit as elsewhere in the document. Only clearer.', by: 'ai' },
    editKey: '["added deceptive design","removed dark"]',
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  api.fetchTracking.mockResolvedValue(state())
  api.compareVersions.mockResolvedValue(comparison())
  api.fetchVersionFile.mockResolvedValue(new Uint8Array([1]))
  api.fetchUpdates.mockResolvedValue({ suggestions: [] })
  api.explainChanges.mockResolvedValue({ ...comparison(), problem: null })
})

describe('a version that was saved after the page opened', () => {
  it('is looked up when a notice leads to it', async () => {
    const user = userEvent.setup()
    useStore.setState({ guidelines: [{ id: 'G1', name: 'Children Code' }], currentUserId: 'u1', users: [{ id: 'u1', name: 'U', role: 'head_auditor', initials: 'U', color: '' }] } as never)
    render(
      <MemoryRouter initialEntries={['/guidelines/G1/compare?from=v1&to=v2']}>
        <Link to="/guidelines/G1/compare?from=v2&to=v3">Notice</Link>
        <Routes><Route path="/guidelines/:id/compare" element={<ComparePage />} /></Routes>
      </MemoryRouter>,
    )
    expect(await after()).toBeInTheDocument()
    api.fetchTracking.mockResolvedValue(state({ versions: [version(3), version(2), version(1)] }))
    await user.click(screen.getByRole('link', { name: 'Notice' }))
    expect(await screen.findByRole('group', { name: 'Version 3' })).toBeInTheDocument()
    expect(api.fetchTracking).toHaveBeenCalledTimes(2)
  })
  it('is not looked for again and again when it does not exist', async () => {
    open('?from=v1&to=gone')
    await waitFor(() => expect(api.fetchTracking).toHaveBeenCalledTimes(2))
    await before()
    expect(api.fetchTracking).toHaveBeenCalledTimes(2)
  })
})

describe('ComparePage', () => {
  it('shows both documents and the changes with the old and new words', async () => {
    open()
    expect(await before()).toBeInTheDocument()
    expect(await after()).toBeInTheDocument()
    const list = await changes()
    expect(list).toHaveLength(3)
    const [added, reworded] = list
    expect(reworded).toHaveTextContent('Accounts must be reviewed private by default.')
    expect(reworded).toHaveTextContent('Page 1')
    expect(added).toHaveTextContent('Page 2, newer')
    expect(reworded.querySelector('del')).toHaveTextContent('reviewed')
    expect(reworded.querySelector('ins')).toHaveTextContent('private')
    expect(api.compareVersions).toHaveBeenCalledWith('G1', 'v1', 'v2', expect.anything())
  })

  it('brings both documents to a change picked in the list', async () => {
    const user = open()
    await after()
    shown.mockClear()
    await user.click((await changes())[1])
    expect(shown).toHaveBeenCalledWith('Version 1', expect.closeTo(0.2, 1))
    expect(shown).toHaveBeenCalledWith('Version 2', expect.closeTo(0.2, 1))
  })

  it('brings a document that is still loading to the picked change once it is open', async () => {
    let arrive = () => {}
    api.fetchVersionFile.mockImplementation((_g, id) => (id === 'v1' ? new Promise((resolve) => { arrive = () => resolve(new Uint8Array([1])) }) : Promise.resolve(new Uint8Array([1]))))
    const user = open()
    await after()
    await user.click((await changes())[1])
    expect(shown).not.toHaveBeenCalledWith('Version 1', expect.anything())
    arrive()
    await before()
    expect(shown).toHaveBeenCalledWith('Version 1', expect.closeTo(0.2, 1))
  })

  it('shows where added text would be in the old document', async () => {
    const user = open()
    await after()
    shown.mockClear()
    await user.click((await changes())[0])
    expect(shown).toHaveBeenCalledWith('Version 2', expect.closeTo(1.5, 1))
    // No text in common and two pages each: the same height.
    expect(shown).toHaveBeenCalledWith('Version 1', expect.closeTo(1.5, 1))
  })

  it('steps through the changes with next and previous', async () => {
    const user = open()
    await after()
    expect(position()).toBe('3 changes')
    expect(screen.getByRole('button', { name: 'Previous change' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Next change' }))
    await user.click(screen.getByRole('button', { name: 'Next change' }))
    expect(position()).toBe('2 of 3')
    await user.click(screen.getByRole('button', { name: 'Next change' }))
    expect(screen.getByRole('button', { name: 'Next change' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Previous change' }))
    expect(position()).toBe('2 of 3')
  })

  it('selects a change clicked on the page', async () => {
    const user = open()
    await user.click(within(await before()).getByRole('button', { name: 'mark 3' }))
    expect((await changes())[2]).toHaveAttribute('aria-current', 'true')
  })

  it('marks only the words on each card, with no label such as stricter or looser', async () => {
    open()
    const [added, reworded, removed] = await changes()
    expect(screen.queryByRole('group', { name: 'Kinds of change' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'What it does to the rule' })).not.toBeInTheDocument()
    for (const card of [reworded, added, removed]) expect(card).not.toHaveTextContent(/^(Reworded|Added|Removed|Moved)|Stricter|Looser|Different|Same meaning/)
    expect(reworded.querySelector('del')).not.toBeNull()
    expect(reworded.querySelector('ins')).not.toBeNull()
    expect(added.querySelector('del')).toBeNull()
    expect(removed.querySelector('ins')).toBeNull()
  })

  it('scrolls the other document along, until that is switched off', async () => {
    const user = open()
    const left = await before()
    await after()
    shown.mockClear()
    await user.click(within(left).getByRole('button', { name: 'scroll' }))
    expect(shown).toHaveBeenCalledWith('Version 2', 0.5)
    shown.mockClear()
    await user.click(screen.getByRole('checkbox', { name: 'Scroll together' }))
    await user.click(within(left).getByRole('button', { name: 'scroll' }))
    expect(shown).not.toHaveBeenCalled()
  })

  it('zooms both documents', async () => {
    const user = open()
    await after()
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(await before()).toHaveAttribute('data-zoom', '1.25')
    expect(await after()).toHaveAttribute('data-zoom', '1.25')
  })

  it('compares other versions from the pickers, the older one always on the left', async () => {
    api.fetchTracking.mockResolvedValue(state({ versions: [version(3), version(2), version(1)] }))
    const user = open()
    await after()
    await user.selectOptions(screen.getByLabelText('Older version'), 'v3')
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/compare?from=v2&to=v3'))
    expect(api.compareVersions).toHaveBeenLastCalledWith('G1', 'v2', 'v3', expect.anything())
  })

  it('compares the two newest versions when none are named', async () => {
    api.fetchTracking.mockResolvedValue(state({ versions: [version(3), version(2), version(1)] }))
    open('')
    await waitFor(() => expect(api.compareVersions).toHaveBeenCalledWith('G1', 'v2', 'v3', expect.anything()))
  })

  it('says there is nothing to compare yet with a single version', async () => {
    api.fetchTracking.mockResolvedValue(state({ versions: [version(1)] }))
    open('')
    expect(await screen.findByText(/needs two versions/i)).toBeInTheDocument()
    expect(api.compareVersions).not.toHaveBeenCalled()
  })

  it('says so when the words are the same', async () => {
    api.compareVersions.mockResolvedValue(comparison({ changes: [], counts: { added: 0, removed: 0, modified: 0, moved: 0 } }))
    open()
    expect(await screen.findByText(/the wording is the same/i)).toBeInTheDocument()
  })

  it('says why the comparison failed and tries again', async () => {
    api.compareVersions.mockRejectedValueOnce(new trackingApi.TrackingApiError(500, 'The server had a problem.'))
    const user = open()
    expect(await screen.findByRole('alert')).toHaveTextContent('The server had a problem.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await changes()).toHaveLength(3)
  })

  it('still lists the changes when one document cannot be opened', async () => {
    api.fetchVersionFile.mockImplementation(async (_g, id) => {
      if (id === 'v1') throw new trackingApi.TrackingApiError(500, 'The saved document could not be read.')
      return new Uint8Array([1])
    })
    open()
    expect(await screen.findByText('The saved document could not be read.')).toBeInTheDocument()
    expect(await changes()).toHaveLength(3)
  })

  describe('two kinds of change', () => {
    it('opens on rule changes, with the ones not checked yet on top', async () => {
      open()
      expect(await tab('Rule changes (3)')).toHaveAttribute('aria-selected', 'true')
      expect(await tab('Wording changes (0)')).toHaveAttribute('aria-selected', 'false')
      expect(within(screen.getByRole('list', { name: 'Not checked yet' })).getByRole('button')).toHaveTextContent('Location is off.')
      const rules = within(screen.getByRole('list', { name: 'Rule changes' })).getAllByRole('button')
      expect(rules.map((card) => card.textContent)).toEqual([expect.stringContaining('Accounts must be'), expect.stringContaining('Keep records for a year.')])
    })

    it('puts a change that changes no rule under wording changes, with its reason', async () => {
      api.compareVersions.mockResolvedValue(withWording())
      const user = open()
      await user.click(await tab('Wording changes (1)'))
      expect(screen.getByRole('list', { name: 'Wording changes' })).toHaveTextContent('Only clearer.')
      expect(position()).toBe('1 change')
    })

    it('opens on wording changes when nothing changes a rule', async () => {
      api.compareVersions.mockResolvedValue(comparison({ changes: [clearer], unjudged: 0 }))
      const user = open()
      expect(await tab('Wording changes (1)')).toHaveAttribute('aria-selected', 'true')
      await user.click(await tab('Rule changes (0)'))
      expect(await screen.findByText('No rule changes.')).toBeInTheDocument()
    })

    it('steps through the open tab only, the ones not checked yet first', async () => {
      api.compareVersions.mockResolvedValue(withWording())
      const user = open()
      await after()
      expect(position()).toBe('3 changes')
      await user.click(screen.getByRole('button', { name: 'Next change' }))
      expect(position()).toBe('1 of 3')
      expect((await changes())[0]).toHaveAttribute('aria-current', 'true')
      await user.click(screen.getByRole('button', { name: 'Next change' }))
      expect((await changes())[1]).toHaveAttribute('aria-current', 'true')
    })

    it('counts the open tab when the picked change is in the other one, and starts there on next', async () => {
      api.compareVersions.mockResolvedValue(withWording())
      const user = open()
      await user.click((await changes())[1])
      await user.click(await tab('Wording changes (1)'))
      expect(position()).toBe('1 change')
      await user.click(screen.getByRole('button', { name: 'Next change' }))
      expect(position()).toBe('1 of 1')
      expect((await changes())[0]).toHaveAttribute('aria-current', 'true')
    })

    it('opens the tab of a change clicked on the page', async () => {
      api.compareVersions.mockResolvedValue(withWording())
      const user = open()
      await user.click(within(await after()).getByRole('button', { name: 'mark 4' }))
      expect(await tab('Wording changes (1)')).toHaveAttribute('aria-selected', 'true')
      expect((await changes())[0]).toHaveAttribute('aria-current', 'true')
    })

    it('keeps working when AI moves the picked change to the other tab', async () => {
      const user = open()
      await user.click((await changes())[0])
      const judged = comparison()
      api.explainChanges.mockResolvedValue({
        ...judged, unjudged: 0, problem: null,
        changes: judged.changes.map((c) => (c.meaning ? c : { ...c, meaning: { direction: 'same', reason: 'Only a note.', by: 'ai' } })),
      })
      await user.click(screen.getByRole('button', { name: 'Explain 1 change with AI' }))
      expect(await tab('Rule changes (2)')).toHaveAttribute('aria-selected', 'true')
      expect(position()).toBe('2 changes')
      await user.click(await tab('Wording changes (1)'))
      expect((await changes())[0]).toHaveAttribute('aria-current', 'true')
      expect((await changes())[0]).toHaveTextContent('Only a note.')
    })
  })

  describe('the same edit in many places', () => {
    const withRenames = () => comparison({ unjudged: 0, changes: [renamed(5, 1), renamed(6, 2), renamed(7, 2), clearer] })
    const groupCard = async () => within(await screen.findByRole('list', { name: 'Wording changes' })).getAllByRole('button')[0]
    const places = () => within(screen.getByRole('list', { name: 'Places' })).getAllByRole('button')

    it('shows as one card at the top of its tab, with the old and new words', async () => {
      api.compareVersions.mockResolvedValue(withRenames())
      open()
      const group = await groupCard()
      expect(group).toHaveTextContent('3 places')
      expect(group.querySelector('del')).toHaveTextContent('dark')
      expect(group.querySelector('ins')).toHaveTextContent('deceptive design')
      expect(group).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('list', { name: 'Places' })).not.toBeInTheDocument()
    })

    it('opens on its first place, lists its places, and brings both documents to each', async () => {
      api.compareVersions.mockResolvedValue(withRenames())
      const user = open()
      await after()
      shown.mockClear()
      await user.click(await groupCard())
      expect(await groupCard()).toHaveAttribute('aria-expanded', 'true')
      expect(places().map((place) => place.textContent)).toEqual(['Page 1', 'Page 2', 'Page 2'])
      expect(places()[0]).toHaveAttribute('aria-current', 'true')
      expect(shown).toHaveBeenCalledWith('Version 2', expect.closeTo(0.3, 1))
      shown.mockClear()
      await user.click(places()[1])
      expect(shown).toHaveBeenCalledWith('Version 1', expect.closeTo(1.3, 1))
      expect(shown).toHaveBeenCalledWith('Version 2', expect.closeTo(1.3, 1))
    })

    it('is stepped through place by place, and stays open', async () => {
      api.compareVersions.mockResolvedValue(withRenames())
      const user = open()
      await user.click(await groupCard())
      await user.click(screen.getByRole('button', { name: 'Next change' }))
      expect(position()).toBe('2 of 4')
      expect(places()[1]).toHaveAttribute('aria-current', 'true')
      expect(await groupCard()).toHaveAttribute('aria-expanded', 'true')
    })

    it('opens on the place clicked on the page', async () => {
      api.compareVersions.mockResolvedValue(withRenames())
      const user = open()
      await user.click(within(await after()).getByRole('button', { name: 'mark 6' }))
      expect(await groupCard()).toHaveAttribute('aria-expanded', 'true')
      expect(places()[1]).toHaveAttribute('aria-current', 'true')
    })
  })

  describe('what the changes mean', () => {
    it('says why a change matters, and who said so', async () => {
      open()
      const [, reworded, removed] = await changes()
      expect(removed).toHaveTextContent('A duty was removed.')
      expect(removed).not.toHaveTextContent('AI')
      expect(reworded).toHaveTextContent('AI')
    })

    it('asks AI about the ones that are still open', async () => {
      let answer: (value: Awaited<ReturnType<typeof api.explainChanges>>) => void = () => {}
      api.explainChanges.mockReturnValue(new Promise((resolve) => { answer = resolve }))
      const user = open()
      await after()
      await user.click(await screen.findByRole('button', { name: 'Explain 1 change with AI' }))
      expect(api.explainChanges).toHaveBeenCalledWith('G1', 'v1', 'v2')
      expect(screen.getByText(/AI is reading/i)).toBeInTheDocument()
      const judged = comparison()
      answer({
        ...judged, unjudged: 0, problem: null,
        changes: judged.changes.map((c) => (c.meaning ? c : { ...c, meaning: { direction: 'stricter', reason: 'It adds a duty.', by: 'ai' } })),
      })
      await waitFor(async () => expect((await changes())[1]).toHaveTextContent('It adds a duty.'))
      expect(screen.queryByRole('button', { name: /Explain/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('list', { name: 'Not checked yet' })).not.toBeInTheDocument()
      expect(within(screen.getByRole('list', { name: 'Rule changes' })).getAllByRole('button')).toHaveLength(3)
    })

    it('goes on by itself until a long document is explained, and shows how far it is', async () => {
      const left = (unjudged: number) => ({ ...comparison({ unjudged }), problem: null })
      let last: (value: ReturnType<typeof left>) => void = () => {}
      api.compareVersions.mockResolvedValue(comparison({ unjudged: 130 }))
      api.explainChanges.mockResolvedValueOnce(left(70)).mockResolvedValueOnce(left(10)).mockReturnValueOnce(new Promise((resolve) => { last = resolve }))
      const user = open()
      await user.click(await screen.findByRole('button', { name: 'Explain 130 changes with AI' }))
      expect(await screen.findByText(/10 left/)).toBeInTheDocument()
      await act(async () => last(left(0)))
      expect(api.explainChanges).toHaveBeenCalledTimes(3)
      expect(screen.queryByText(/AI is reading/i)).not.toBeInTheDocument()
    })

    it('stops when asking again brings nothing new, or when the page is left', async () => {
      const left = (unjudged: number) => ({ ...comparison({ unjudged }), problem: null })
      api.compareVersions.mockResolvedValue(comparison({ unjudged: 130 }))
      api.explainChanges.mockResolvedValueOnce(left(70)).mockResolvedValueOnce(left(70))
      const user = open()
      await user.click(await screen.findByRole('button', { name: 'Explain 130 changes with AI' }))
      expect(await screen.findByRole('button', { name: 'Explain 70 changes with AI' })).toBeEnabled()
      expect(api.explainChanges).toHaveBeenCalledTimes(2)
      let answer: (value: ReturnType<typeof left>) => void = () => {}
      api.explainChanges.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
      await user.click(screen.getByRole('button', { name: 'Explain 70 changes with AI' }))
      await user.click(screen.getByRole('link', { name: 'Version history' }))
      await act(async () => answer(left(10)))
      expect(api.explainChanges).toHaveBeenCalledTimes(3)
    })

    it('says why some are still open, and keeps the ones it knows', async () => {
      api.explainChanges.mockResolvedValueOnce({ ...comparison(), problem: 'The AI service is busy.' })
      const user = open()
      await user.click(await screen.findByRole('button', { name: 'Explain 1 change with AI' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('The AI service is busy.')
      api.explainChanges.mockRejectedValueOnce(new trackingApi.TrackingApiError(0, 'Could not reach the server.'))
      await user.click(screen.getByRole('button', { name: 'Explain 1 change with AI' }))
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not reach the server.'))
      expect(await changes()).toHaveLength(3)
    })

    it('does not offer AI when the server has none', async () => {
      api.compareVersions.mockResolvedValue(comparison({ canAsk: false }))
      open()
      expect(await screen.findByText(/1 change is not explained/i)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Explain/ })).not.toBeInTheDocument()
    })
  })

  describe('checklist updates', () => {
    it('lets an admin look for them and opens them', async () => {
      api.suggestUpdates.mockResolvedValue({ found: 2, problem: null, suggestions: [update(), update({ id: 's2' })] })
      const user = open('?from=v1&to=v2', 'admin')
      await user.click(await screen.findByRole('button', { name: 'Find checklist updates' }))
      expect(api.suggestUpdates).toHaveBeenCalledWith('G1', 'v1', 'v2')
      await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/updates'))
    })

    it('has the open changes explained first, so that none is missing from the updates', async () => {
      api.explainChanges.mockResolvedValueOnce({ ...comparison({ unjudged: 0 }), problem: null })
      api.suggestUpdates.mockResolvedValue({ found: 1, problem: null, suggestions: [update()] })
      const user = open('?from=v1&to=v2', 'admin')
      await after()
      await user.click(await screen.findByRole('button', { name: 'Find checklist updates' }))
      await waitFor(() => expect(api.suggestUpdates).toHaveBeenCalledTimes(1))
      expect(api.explainChanges.mock.invocationCallOrder[0]).toBeLessThan(api.suggestUpdates.mock.invocationCallOrder[0])
    })

    it('does not pull the admin back who went elsewhere in the meantime', async () => {
      let answer: (value: Awaited<ReturnType<typeof api.suggestUpdates>>) => void = () => {}
      api.suggestUpdates.mockReturnValue(new Promise((resolve) => { answer = resolve }))
      const user = open('?from=v1&to=v2', 'admin')
      await user.click(await screen.findByRole('button', { name: 'Find checklist updates' }))
      await user.click(screen.getByRole('link', { name: 'Version history' }))
      expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/versions')
      await act(async () => answer({ found: 1, problem: null, suggestions: [update()] }))
      expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/versions')
    })

    it('leads to the updates that were found already', async () => {
      api.fetchUpdates.mockResolvedValue({ suggestions: [update(), update({ id: 's2', status: 'accepted' }), update({ id: 's3', versionId: 'v9' })] })
      open('?from=v1&to=v2', 'admin')
      expect(await screen.findByRole('link', { name: 'Review 1 update' })).toHaveAttribute('href', '/guidelines/G1/updates')
      expect(screen.getByRole('button', { name: 'Find checklist updates' })).toBeInTheDocument()
    })

    it('says so when the checklist is not about what changed', async () => {
      api.suggestUpdates.mockResolvedValue({ found: 0, problem: null, suggestions: [] })
      const user = open('?from=v1&to=v2', 'admin')
      await user.click(await screen.findByRole('button', { name: 'Find checklist updates' }))
      expect(await screen.findByRole('status')).toHaveTextContent(/nothing in the checklist needs to change/i)
      expect(screen.getByTestId('address')).toHaveTextContent('/guidelines/G1/compare')
    })

    it('says why it failed', async () => {
      api.suggestUpdates.mockRejectedValue(new trackingApi.TrackingApiError(500, 'The server had a problem.'))
      const user = open('?from=v1&to=v2', 'admin')
      await user.click(await screen.findByRole('button', { name: 'Find checklist updates' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('The server had a problem.')
    })

    it('is for admins only', async () => {
      open()
      expect(await changes()).toHaveLength(3)
      expect(screen.queryByRole('button', { name: 'Find checklist updates' })).not.toBeInTheDocument()
    })
  })
})

describe('the two versions lined up', () => {
  const linedUpComparison = () => comparison({ rows: [{ before: { from: 0, to: 2 }, after: { from: 0, to: 2 }, changeId: null }], textBoxes: { before: [], after: [] } })
  const lined = () => screen.findByRole('group', { name: 'Lined up' })
  const viewButton = (name: string) => screen.getByRole('button', { name })

  beforeEach(() => {
    api.compareVersions.mockResolvedValue(linedUpComparison())
  })

  it('opens lined up, with whole pages one click away and back', async () => {
    const user = open()
    expect(await lined()).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Version 1' })).not.toBeInTheDocument()
    expect(viewButton('Lined up')).toHaveAttribute('aria-pressed', 'true')
    await user.click(viewButton('Whole pages'))
    expect(await before()).toBeInTheDocument()
    expect(await after()).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Lined up' })).not.toBeInTheDocument()
    await user.click(viewButton('Lined up'))
    expect(await lined()).toBeInTheDocument()
  })

  it('offers to scroll together only with whole pages', async () => {
    const user = open()
    await lined()
    expect(screen.queryByRole('checkbox', { name: 'Scroll together' })).not.toBeInTheDocument()
    await user.click(viewButton('Whole pages'))
    expect(screen.getByRole('checkbox', { name: 'Scroll together' })).toBeInTheDocument()
  })

  it('shows a change picked in the list or with the stepper', async () => {
    const user = open()
    await lined()
    await user.click((await changes())[1])
    expect(linedUp).toHaveBeenLastCalledWith(1)
    await user.click(screen.getByRole('button', { name: 'Next change' }))
    expect(linedUp).toHaveBeenLastCalledWith(3)
  })

  it('picks in the list a change clicked on the page', async () => {
    const user = open()
    await user.click(within(await lined()).getByRole('button', { name: 'lined mark 3' }))
    expect((await changes())[2]).toHaveAttribute('aria-current', 'true')
    expect(await lined()).toHaveAttribute('data-selected', '3')
  })

  it('zooms the lined-up view', async () => {
    const user = open()
    await lined()
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(await lined()).toHaveAttribute('data-zoom', '1.25')
  })

  it('keeps the open side on a phone when a change only the other side has is picked', async () => {
    const user = open()
    await lined()
    await user.click(screen.getByRole('button', { name: 'Older' }))
    await user.click(within(await lined()).getByRole('button', { name: 'lined mark 2' }))
    expect(await lined()).toHaveAttribute('data-side', 'before')
  })

  it('keeps the picked change in view when switching to whole pages', async () => {
    const user = open()
    await lined()
    await user.click((await changes())[1])
    shown.mockClear()
    await user.click(viewButton('Whole pages'))
    await waitFor(() => expect(shown).toHaveBeenCalledWith('Version 2', expect.closeTo(0.2, 1)))
  })

  it('shows whole pages, with no switch, when the comparison has no rows', async () => {
    api.compareVersions.mockResolvedValue(comparison())
    open()
    expect(await before()).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Lined up' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lined up' })).not.toBeInTheDocument()
  })
})
