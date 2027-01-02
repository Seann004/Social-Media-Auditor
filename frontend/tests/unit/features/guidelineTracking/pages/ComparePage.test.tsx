import { forwardRef, useImperativeHandle } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinedUpHandle, LinedUpPaneProps } from '../../../../../src/features/guidelineTracking/components/LinedUpPane'
import type { PdfPaneHandle, PdfPaneProps } from '../../../../../src/features/guidelineTracking/components/PdfPane'

const shown = vi.fn()
// Drawing a PDF needs a real browser: the end-to-end test does that. Here a pane says what it was told.
vi.mock('../../../../../src/features/guidelineTracking/components/PdfPane', () => ({
  default: forwardRef<PdfPaneHandle, PdfPaneProps>(function FakePane({ label, zoom, marks, activeId, activePart, onSelect, onHover, onGo, onPlace }, ref) {
    useImperativeHandle(ref, () => ({ show: (place: number) => shown(label, place) }))
    return (
      <div aria-label={label} role="group" data-zoom={zoom} data-active={activeId ?? ''} data-part={activePart ?? ''}>
        <button data-points type="button" onClick={() => onSelect?.(1, 2)} onMouseEnter={() => onHover?.(1, 2)} onMouseLeave={() => onHover?.(null)}>third word of 1</button>
        {[...marks.values()].flat().map((m) => <button key={m.changeId} data-points type="button" onClick={() => onSelect?.(m.changeId)} onMouseEnter={() => onHover?.(m.changeId)} onMouseLeave={() => onHover?.(null)}>mark {m.changeId}</button>)}
        <button type="button" onClick={() => onGo?.(1)}>go to 1</button>
        <button type="button" onClick={() => onPlace?.(0.5)}>scroll</button>
      </div>
    )
  }),
}))
const linedUp = vi.fn()
// The lined-up view says what it was told too. Its own tests draw rows from a fake document.
vi.mock('../../../../../src/features/guidelineTracking/components/LinedUpPane', () => ({
  default: forwardRef<LinedUpHandle, LinedUpPaneProps>(function FakeLinedUp({ zoom, marks, activeId, onSelect, onHover, side }, ref) {
    useImperativeHandle(ref, () => ({ show: (changeId: number, at?: string) => (at ? linedUp(changeId, at) : linedUp(changeId)), showPlace: (at: string, place: number) => linedUp(at, place) }))
    const ids = [...new Set([...marks.before.values(), ...marks.after.values()].flat().map((m) => m.changeId))]
    return (
      <div aria-label="Lined up" role="group" data-zoom={zoom} data-side={side} data-active={activeId ?? ''}>
        {ids.map((id) => <button key={id} data-points type="button" onClick={() => onSelect(id)} onMouseEnter={() => onHover(id)} onMouseLeave={() => onHover(null)}>lined mark {id}</button>)}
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
}))

import * as trackingApi from '../../../../../src/features/guidelineTracking/api'
import ComparePage from '../../../../../src/features/guidelineTracking/pages/ComparePage'
import { useStore } from '../../../../../src/store/useStore'
import { textKey } from '../../../../../src/features/guidelineTracking/changeLine'
import { comparison, state, version } from '../sample'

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
const position = () => screen.getByTestId('position').textContent
const line = () => screen.getByTestId('change-line').textContent
const button = (name: string | RegExp) => screen.getByRole('button', { name })

beforeEach(() => {
  vi.clearAllMocks()
  api.fetchTracking.mockResolvedValue(state())
  api.compareVersions.mockResolvedValue(comparison())
  api.fetchVersionFile.mockResolvedValue(new Uint8Array([1]))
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
  it('shows both documents, with no list of changes beside them', async () => {
    open()
    expect(await before()).toBeInTheDocument()
    expect(await after()).toBeInTheDocument()
    expect(position()).toBe('3 changes')
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    expect(screen.queryByText(/Rule changes|Wording changes|Find checklist updates/)).not.toBeInTheDocument()
  })

  it.each([['older', before, after], ['newer', after, before]] as const)('lights up the change on both sides when the %s side is pointed at', async (_, here, there) => {
    const user = open()
    await here()
    await there()
    await user.hover(within(await here()).getByRole('button', { name: 'mark 1' }))
    expect(await here()).toHaveAttribute('data-active', '1')
    expect(await there()).toHaveAttribute('data-active', '1')
    expect(line()).toBe('Reworded · page 1')
    await user.unhover(within(await here()).getByRole('button', { name: 'mark 1' }))
    expect(await there()).toHaveAttribute('data-active', '')
  })

  it('lights up one changed bit on both sides, keeps it once clicked, and shows the whole change again with the arrows', async () => {
    const user = open()
    const word = within(await before()).getByRole('button', { name: 'third word of 1' })
    await user.hover(word)
    for (const side of [await before(), await after()]) {
      expect(side).toHaveAttribute('data-active', '1')
      expect(side).toHaveAttribute('data-part', '2')
    }
    await user.unhover(word)
    expect(await after()).toHaveAttribute('data-part', '')
    await user.click(word)
    await user.unhover(word)
    expect(await after()).toHaveAttribute('data-part', '2')
    fireEvent.click(button('Next change'))
    fireEvent.click(button('Previous change'))
    expect(await after()).toHaveAttribute('data-active', '1')
    expect(await after()).toHaveAttribute('data-part', '')
  })

  it('leaves the change pointed at when the arrows move on', async () => {
    const user = open()
    await user.hover(within(await before()).getByRole('button', { name: 'mark 3' }))
    fireEvent.click(button('Next change'))
    expect(await after()).toHaveAttribute('data-active', '1')
  })

  it('goes dark when a mark is gone from under the pointer', async () => {
    const user = open()
    await user.hover(within(await before()).getByRole('button', { name: 'mark 3' }))
    // Scrolled away: the browser says what is under the pointer now, not that the mark was left.
    fireEvent.mouseOver(await before())
    expect(await after()).toHaveAttribute('data-active', '')
  })

  it('keeps a change that was clicked after the pointer leaves it', async () => {
    const user = open()
    const mark = within(await before()).getByRole('button', { name: 'mark 3' })
    await user.click(mark)
    await user.unhover(mark)
    expect(await after()).toHaveAttribute('data-active', '3')
    expect(position()).toBe('3 of 3')
    expect(line()).toBe('No longer in the newer version · page 2')
  })

  it('brings both documents to a change picked with the arrows, in reading order', async () => {
    const user = open()
    await after()
    expect(button('Previous change')).toBeDisabled()
    shown.mockClear()
    await user.click(button('Next change'))
    expect(shown).toHaveBeenCalledWith('Version 1', expect.closeTo(0.2, 1))
    expect(shown).toHaveBeenCalledWith('Version 2', expect.closeTo(0.2, 1))
    shown.mockClear()
    await user.click(button('Next change'))
    expect(line()).toBe('New in the newer version · page 2')
    // No text in common and two pages each: the same height in the older one.
    expect(shown).toHaveBeenCalledWith('Version 1', expect.closeTo(1.5, 1))
    await user.click(button('Next change'))
    expect(position()).toBe('3 of 3')
    expect(button('Next change')).toBeDisabled()
    await user.click(button('Previous change'))
    expect(position()).toBe('2 of 3')
  })

  it('brings a document that is still loading to the picked change once it is open', async () => {
    let arrive = () => {}
    api.fetchVersionFile.mockImplementation((_g, id) => (id === 'v1' ? new Promise((resolve) => { arrive = () => resolve(new Uint8Array([1])) }) : Promise.resolve(new Uint8Array([1]))))
    const user = open()
    await after()
    await user.click(button('Next change'))
    expect(shown).not.toHaveBeenCalledWith('Version 1', expect.anything())
    arrive()
    await before()
    expect(shown).toHaveBeenCalledWith('Version 1', expect.closeTo(0.2, 1))
  })

  it('goes to the match alone when its note is clicked', async () => {
    const user = open()
    await user.hover(within(await after()).getByRole('button', { name: 'mark 1' }))
    shown.mockClear()
    await user.click(within(await before()).getByRole('button', { name: 'go to 1' }))
    expect(shown).toHaveBeenCalledTimes(1)
    expect(shown).toHaveBeenCalledWith('Version 1', expect.closeTo(0.2, 1))
    expect(await after()).toHaveAttribute('data-active', '1')
  })

  it('offers to show a picked change in the other version, for a phone', async () => {
    const user = open()
    await after()
    await user.click(button('Next change'))
    expect(button('Newer')).toHaveAttribute('aria-pressed', 'true')
    await user.click(button('Show in the older version'))
    expect(button('Older')).toHaveAttribute('aria-pressed', 'true')
    expect(button('Show in the newer version')).toBeInTheDocument()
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

  it('says that it compares, above the documents', async () => {
    api.compareVersions.mockReturnValue(new Promise(() => {}))
    open()
    expect(await screen.findByText('Comparing the two documents…')).toBeInTheDocument()
  })

  it('says so when the words are the same', async () => {
    api.compareVersions.mockResolvedValue(comparison({ changes: [], counts: { added: 0, removed: 0, modified: 0, moved: 0 }, inPlace: 1 }))
    open()
    expect(await screen.findByText(/the wording is the same/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next change' })).not.toBeInTheDocument()
  })

  it('says why the comparison failed and tries again', async () => {
    api.compareVersions.mockRejectedValueOnce(new trackingApi.TrackingApiError(500, 'The server had a problem.'))
    const user = open()
    expect(await screen.findByRole('alert')).toHaveTextContent('The server had a problem.')
    await user.click(button('Try again'))
    await waitFor(() => expect(position()).toBe('3 changes'))
  })

  it('still counts the changes when one document cannot be opened', async () => {
    api.fetchVersionFile.mockImplementation(async (_g, id) => {
      if (id === 'v1') throw new trackingApi.TrackingApiError(500, 'The saved document could not be read.')
      return new Uint8Array([1])
    })
    open()
    expect(await screen.findByText('The saved document could not be read.')).toBeInTheDocument()
    expect(position()).toBe('3 changes')
  })

  describe('from a link to one change', () => {
    const [change] = comparison().changes
    const key = textKey(change.before!.text, change.after!.text)

    it('opens at that change', async () => {
      open(`?from=v1&to=v2&change=${key}&page=2`)
      await waitFor(() => expect(position()).toBe('1 of 3'))
      await after()
      expect(shown).toHaveBeenCalledWith('Version 2', expect.closeTo(0.2, 1))
    })

    it('opens at its page when that change is gone', async () => {
      open('?from=v1&to=v2&change=gone&page=2')
      await after()
      await waitFor(() => expect(shown).toHaveBeenCalledWith('Version 2', 1))
      expect(position()).toBe('3 changes')
    })
  })
})

const ROWS = { rows: [{ before: { from: 0, to: 2 }, after: { from: 0, to: 2 }, changeId: null }], textBoxes: { before: [], after: [] } }
const lined = () => screen.findByRole('group', { name: 'Lined up' })

describe('the two versions lined up', () => {
  beforeEach(() => {
    api.compareVersions.mockResolvedValue(comparison(ROWS))
  })

  it('opens lined up, with whole pages one click away and back', async () => {
    const user = open()
    expect(await lined()).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Version 1' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Scroll together' })).not.toBeInTheDocument()
    expect(button('Lined up')).toHaveAttribute('aria-pressed', 'true')
    await user.click(button('Whole pages'))
    expect(await before()).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Scroll together' })).toBeChecked()
    expect(screen.queryByRole('group', { name: 'Lined up' })).not.toBeInTheDocument()
    await user.click(button('Lined up'))
    expect(await lined()).toBeInTheDocument()
  })

  it('lights up what is pointed at, and shows a change picked with the arrows', async () => {
    const user = open()
    await user.hover(within(await lined()).getByRole('button', { name: 'lined mark 3' }))
    expect(await lined()).toHaveAttribute('data-active', '3')
    await user.click(button('Next change'))
    expect(linedUp).toHaveBeenLastCalledWith(1)
  })

  it('goes to either side of a picked change', async () => {
    const user = open()
    await user.click(within(await lined()).getByRole('button', { name: 'lined mark 1' }))
    await user.click(button('Show in the older version'))
    expect(linedUp).toHaveBeenLastCalledWith(1, 'before')
    expect(await lined()).toHaveAttribute('data-side', 'before')
  })

  it('shows where moved text is on the side a phone switches to', async () => {
    const [first, ...rest] = comparison().changes
    api.compareVersions.mockResolvedValue(comparison({ ...ROWS, changes: [{ ...first, type: 'moved' }, ...rest] }))
    const user = open()
    await user.click(within(await lined()).getByRole('button', { name: 'lined mark 1' }))
    await user.click(button('Older'))
    expect(linedUp).toHaveBeenLastCalledWith(1, 'before')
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
    await user.click(button('Older'))
    await user.click(within(await lined()).getByRole('button', { name: 'lined mark 2' }))
    expect(await lined()).toHaveAttribute('data-side', 'before')
  })

  it('keeps the picked change in view when switching to whole pages', async () => {
    const user = open()
    await lined()
    await user.click(button('Next change'))
    shown.mockClear()
    await user.click(button('Whole pages'))
    await waitFor(() => expect(shown).toHaveBeenCalledWith('Version 2', expect.closeTo(0.2, 1)))
  })

  it('shows whole pages, with no switch, when the comparison has no rows', async () => {
    api.compareVersions.mockResolvedValue(comparison())
    open()
    expect(await before()).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Lined up' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lined up' })).not.toBeInTheDocument()
  })

  it('opens at the page of a change that is gone', async () => {
    open('?from=v1&to=v2&change=gone&page=2')
    await lined()
    await waitFor(() => expect(linedUp).toHaveBeenCalledWith('after', 1))
  })
})

describe('a guideline that was largely rewritten', () => {
  const NOTICE = /largely rewritten/i

  it('starts with both documents whole, each scrolling by itself, and says why', async () => {
    api.compareVersions.mockResolvedValue(comparison({ ...ROWS, inPlace: 0.59 }))
    open()
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    expect(await before()).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Scroll together' })).not.toBeChecked()
  })

  it('stays lined up once that is chosen', async () => {
    api.compareVersions.mockResolvedValue(comparison({ ...ROWS, inPlace: 0.2 }))
    const user = open()
    await screen.findByText(NOTICE)
    await user.click(button('Lined up'))
    expect(await lined()).toBeInTheDocument()
    await user.click(button('Next change'))
    expect(await lined()).toBeInTheDocument()
  })

  it.each([[0.6], [undefined]])('starts lined up from 60%% in place, or when an older server does not say (%s)', async (inPlace) => {
    api.compareVersions.mockResolvedValue(comparison({ ...ROWS, inPlace }))
    open()
    expect(await lined()).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
  })
})
