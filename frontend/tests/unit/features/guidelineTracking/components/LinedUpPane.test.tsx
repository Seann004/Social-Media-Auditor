import { createRef } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PageSliceProps } from '../../../../../src/features/guidelineTracking/components/PageSlice'

// Drawing needs a real browser: the end-to-end test does that. Here a strip of a page says which part it is.
vi.mock('../../../../../src/features/guidelineTracking/components/PageSlice', () => ({
  default: ({ index, from, to }: PageSliceProps) => <div data-slice={index + 1} data-from={from} data-to={to} />,
}))
vi.mock('../../../../../src/features/guidelineTracking/usePdf', () => ({ usePdf: vi.fn() }))

import LinedUpPane, { type LinedUpHandle } from '../../../../../src/features/guidelineTracking/components/LinedUpPane'
import { marksOf } from '../../../../../src/features/guidelineTracking/marks'
import type { LoadedPdf } from '../../../../../src/features/guidelineTracking/pdfFile'
import type { AlignedRow } from '../../../../../src/features/guidelineTracking/types'
import { usePdf } from '../../../../../src/features/guidelineTracking/usePdf'
import { comparison } from '../sample'

// Two pages of 600 by 800 points in each version. A pane 636 pixels wide holds two pages 300 wide (400 tall) with 12 around them.
const pdf = (): LoadedPdf => ({ document: {} as PDFDocumentProxy, sizes: [{ width: 600, height: 800 }, { width: 600, height: 800 }], close: () => {} })
const opened = { pdf: pdf(), error: null }
const row = (before: [number, number], after: [number, number], changeId: number | null = null): AlignedRow => ({
  before: { from: before[0], to: before[1] },
  after: { from: after[0], to: after[1] },
  changeId,
})
// The sample's three changes: 1 reworded on page 1, 2 added on page 2, 3 removed on page 2.
const ROWS = [
  row([0, 0.19], [0, 0.19]),
  row([0.19, 0.23], [0.19, 0.25], 1), // the newer sentence is 8 pixels taller
  row([0.23, 1.45], [0.25, 1.45]),
  row([1.45, 1.45], [1.45, 1.55], 2), // starts 636 pixels down
  row([1.45, 1.65], [1.55, 1.75]),
  row([1.65, 1.75], [1.75, 1.75], 3), // starts 756 pixels down
  row([1.75, 2], [1.75, 2]),
]
const COMPARED = comparison({ rows: ROWS, textBoxes: { before: [], after: [] } })
const MARKS = { before: marksOf(COMPARED.changes, 'before'), after: marksOf(COMPARED.changes, 'after') }

let height = 500

beforeEach(() => {
  height = 500
  vi.mocked(usePdf).mockReturnValue(opened)
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(636)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => height)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function show(over: { side?: 'before' | 'after'; compared?: typeof COMPARED | null } = {}) {
  const [onSelect, onHover, onGo] = [vi.fn(), vi.fn(), vi.fn()]
  const ref = createRef<LinedUpHandle>()
  const props = { guidelineId: 'G1', versionIds: { before: 'v1', after: 'v2' }, zoom: 1, marks: MARKS, activeId: null as number | null, onSelect, onHover, onGo, side: over.side ?? 'after' as const }
  const view = render(<LinedUpPane ref={ref} {...props} comparison={over.compared === undefined ? COMPARED : over.compared} />)
  const pane = () => screen.getByRole('region', { name: 'Both versions, lined up' })
  const side = (index: number, name: 'before' | 'after') => view.container.querySelector<HTMLElement>(`[data-row="${index}"] [data-side="${name}"]`)
  return { ...view, ref, pane, side, onSelect, onHover, onGo, props }
}

describe('LinedUpPane', () => {
  it('says it is opening the documents until both are open', () => {
    vi.mocked(usePdf).mockImplementation((_g, id) => (id === 'v1' ? { pdf: null, error: null } : opened))
    show()
    expect(screen.getByText('Opening the documents…')).toBeInTheDocument()
  })

  it('says so when a document cannot be opened', () => {
    vi.mocked(usePdf).mockImplementation((_g, id) => (id === 'v1' ? { pdf: null, error: 'The saved document could not be read.' } : opened))
    show()
    expect(screen.getByRole('alert')).toHaveTextContent('The saved document could not be read.')
  })

  it('draws the rows in two columns, each with the strips of its pages', () => {
    const { container, side } = show()
    expect(container.querySelectorAll('[data-row]')).toHaveLength(7)
    const part = (s: Element, name: string) => Math.round(Number(s.getAttribute(name)) * 1000) / 1000
    const strips = [...side(2, 'before')!.querySelectorAll('[data-slice]')].map((s) => [s.getAttribute('data-slice'), part(s, 'data-from'), part(s, 'data-to')])
    expect(strips).toEqual([['1', 0.23, 1], ['2', 0, 0.45]])
  })

  it('draws only the rows near the screen', () => {
    height = 100
    const { container } = show()
    expect([...container.querySelectorAll('[data-row]')].map((r) => r.getAttribute('data-row'))).toEqual(['0', '1', '2'])
  })

  it('fills the older side opposite added text with a green gap that says so', () => {
    const gap = show().side(3, 'before')!.querySelector('[data-gap]')
    expect(gap).toHaveAttribute('data-gap', 'added')
    expect(gap).toHaveTextContent('Added in the newer version')
    expect(gap?.className).toContain('emerald')
  })

  it('fills the newer side opposite removed text with a red gap that says so', () => {
    const gap = show().side(5, 'after')!.querySelector('[data-gap]')
    expect(gap).toHaveAttribute('data-gap', 'removed')
    expect(gap).toHaveTextContent('Not in the newer version')
    expect(gap?.className).toContain('rose')
  })

  it('gives a gap too small for words no label', () => {
    const small = [row([0, 1.45], [0, 1.45]), row([1.45, 1.45], [1.45, 1.49], 2), row([1.45, 2], [1.49, 2])] // the added text is 16 pixels tall
    const gap = show({ compared: comparison({ rows: small, textBoxes: { before: [], after: [] } }) }).side(1, 'before')!.querySelector('[data-gap]')
    expect(gap).toHaveAttribute('data-gap', 'added')
    expect(gap).toHaveTextContent('')
  })

  it('leaves the older side beside reworded text plain, since its words are marked on the page', () => {
    const { side, onSelect } = show()
    const gap = side(1, 'before')!.querySelector('[data-gap]')
    expect(gap).toHaveAttribute('data-gap', 'plain')
    expect(gap?.className).toContain('bg-white')
    fireEvent.click(gap!)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('draws no strips while the pane has no width, as when a phone shows the list of changes', () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(0)
    const { container } = show()
    expect(container.querySelector('[data-slice]')).toBeNull()
  })

  it('draws only the strips of a long row that are near the screen', () => {
    const eightPages = { ...pdf(), sizes: Array.from({ length: 8 }, () => ({ width: 600, height: 800 })) }
    vi.mocked(usePdf).mockReturnValue({ pdf: eightPages, error: null })
    // One row of eight whole pages, each 400 pixels tall after its 24 pixel page line.
    const { side, pane } = show({ compared: comparison({ rows: [row([0, 8], [0, 8])], textBoxes: { before: [], after: [] } }) })
    const drawn = () => [...side(0, 'before')!.querySelectorAll('[data-slice]')].map((s) => s.getAttribute('data-slice'))
    expect(drawn()).toEqual(['1', '2', '3'])
    pane().scrollTop = 2000
    fireEvent.scroll(pane())
    expect(drawn()).toEqual(['3', '4', '5', '6', '7', '8'])
  })

  it('picks the change of a gap clicked', () => {
    const { side, onSelect } = show()
    fireEvent.click(side(3, 'before')!.querySelector('[data-gap]')!)
    expect(onSelect).toHaveBeenCalledWith(2)
  })

  it('puts a line with the page number before each new page', () => {
    const { side } = show()
    expect(side(0, 'before')).toHaveTextContent('Page 1')
    expect(side(2, 'before')).toHaveTextContent('Page 2')
    expect(side(4, 'before')).not.toHaveTextContent('Page')
  })

  it('brings a change to the reading line, 30% down the pane', () => {
    const { ref, pane } = show()
    act(() => ref.current?.show(3))
    expect(pane().scrollTop).toBe(12 + 756 - 150)
  })

  it('brings a change asked for before the documents opened to the reading line once they are', () => {
    vi.mocked(usePdf).mockReturnValue({ pdf: null, error: null })
    const { ref, rerender, props, pane } = show()
    act(() => ref.current?.show(2))
    vi.mocked(usePdf).mockReturnValue(opened)
    rerender(<LinedUpPane ref={ref} {...props} comparison={COMPARED} />)
    expect(pane().scrollTop).toBe(12 + 636 - 150)
  })

  it('shows only the side chosen on a phone', () => {
    vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }))
    const { container } = show({ side: 'before' })
    expect(container.querySelectorAll('[data-side="before"]').length).toBeGreaterThan(0)
    expect(container.querySelector('[data-side="after"]')).toBeNull()
  })

  it('brings moved text to where the side shown on a phone has it', () => {
    vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }))
    const [first, ...others] = COMPARED.changes
    // On page 1 of the older version, on page 2 of the newer one.
    const moved = { ...first, type: 'moved' as const, after: { ...first.after!, page: 2, rects: first.after!.rects.map((r) => ({ ...r, page: 2 })) } }
    const { ref, pane } = show({ side: 'before', compared: { ...COMPARED, changes: [moved, ...others], rows: [row([0, 2], [0, 2])] } })
    act(() => ref.current?.show(1))
    const older = pane().scrollTop
    act(() => ref.current?.show(1, 'after'))
    expect(pane().scrollTop).toBeGreaterThan(older)
  })

  it('says which page each side is on at the reading line', () => {
    const { ref, container } = show()
    const pages = () => [...container.querySelectorAll('[data-pages]')].map((p) => `${p.getAttribute('data-pages')}: ${p.textContent}`)
    expect(pages()).toEqual(['before: Page 1 of 2', 'after: Page 1 of 2'])
    act(() => ref.current?.show(3))
    expect(pages()).toEqual(['before: Page 2 of 2', 'after: Page 2 of 2'])
  })

  it('reports the change of a gap pointed at, and lights the gap of the active change', () => {
    const { side, onHover, rerender, props } = show()
    const gap = () => side(3, 'before')!.querySelector('[data-gap]')!
    fireEvent.mouseEnter(gap())
    expect(onHover).toHaveBeenLastCalledWith(2)
    fireEvent.mouseLeave(gap())
    expect(onHover).toHaveBeenLastCalledWith(null)
    expect(gap()).not.toHaveAttribute('data-active')
    rerender(<LinedUpPane {...props} comparison={COMPARED} activeId={2} />)
    expect(gap()).toHaveAttribute('data-active')
  })

  describe('text that moved', () => {
    const rect = (page: number, y: number) => ({ page, x: 0.1, y, w: 0.3, h: 0.02, strong: false })
    const moved = { id: 5, type: 'moved' as const, clause: null, parts: [], before: { page: 1, text: 'm', rects: [rect(1, 0.1)] }, after: { page: 2, text: 'm', rects: [rect(2, 0.9)] } }
    const compared = comparison({ rows: ROWS, textBoxes: { before: [], after: [] }, changes: [...COMPARED.changes, moved] })
    const marks = { before: marksOf(compared.changes, 'before'), after: marksOf(compared.changes, 'after') }

    it('says on which page the other side has it while it is off screen, and goes there', () => {
      height = 200
      const { rerender, props, onGo } = show({ compared })
      expect(screen.queryByRole('button', { name: /On page/ })).toBeNull()
      rerender(<LinedUpPane {...props} marks={marks} comparison={compared} activeId={5} hoveredId={5} />)
      fireEvent.click(screen.getByRole('button', { name: 'On page 2. Click to go there' }))
      expect(onGo).toHaveBeenCalledWith(5, 'after')
    })

    it('can be brought to the reading line on either side', () => {
      height = 200
      const { ref, pane } = show({ compared })
      act(() => ref.current?.show(5, 'before'))
      expect(pane().scrollTop).toBe(16) // 12 around the page, 24 for its line, 40 down it, less 60 to the reading line
      act(() => ref.current?.show(5, 'after'))
      expect(pane().scrollTop).toBeGreaterThan(700)
    })
  })
})
