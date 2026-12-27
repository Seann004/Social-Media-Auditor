import { describe, expect, it } from 'vitest'
import { DIVIDER, layoutRows, pageAt, rowAt, rowOfChange, rowsInView, shownPart, type RowLayout } from '../../../../src/features/guidelineTracking/rowLayout'
import type { AlignedRow, Change, ChangeType, HighlightRect, TextBox } from '../../../../src/features/guidelineTracking/types'

// Pages of 600 by 800 points, shown 300 pixels wide, so each page is 400 pixels tall.
const PAGES = [{ width: 600, height: 800 }, { width: 600, height: 800 }]
const SIZES = { before: PAGES, after: PAGES }
const NO_BOXES = { before: [] as TextBox[], after: [] as TextBox[] }

const row = (before: [number, number], after: [number, number], changeId: number | null = null): AlignedRow => ({
  before: { from: before[0], to: before[1] },
  after: { from: after[0], to: after[1] },
  changeId,
})

// Row 0: half a page each. Row 1, a change: the older side runs a quarter page into page 2, the newer half a page.
// Row 2: the rest of page 2 on each side.
const ROWS = [row([0, 0.5], [0, 0.5]), row([0.5, 1.25], [0.5, 1.5], 1), row([1.25, 2], [1.5, 2])]
// What each change in these rows is: 1 and 3 add text, 2 removes some.
const TYPES = new Map<number, ChangeType>([[1, 'added'], [2, 'removed'], [3, 'added']])
const laid = (rows: AlignedRow[] = ROWS, width = 300, boxes = NO_BOXES, types = TYPES): RowLayout => layoutRows(rows, boxes, SIZES, width, types)
const round = (n: number) => Math.round(n * 1000) / 1000

describe('shownPart', () => {
  it('leaves out the blank margins above and below the text', () => {
    expect(shownPart({ page: 1, top: 0.03, bottom: 0.96 }).map(round)).toEqual([0.02, 0.97])
  })

  it('never leaves out the body of a page, so pictures there are kept', () => {
    expect(shownPart({ page: 1, top: 0.4, bottom: 0.5 }).map(round)).toEqual([0.07, 0.93])
  })

  it('shows a page without text whole', () => {
    expect(shownPart(undefined)).toEqual([0, 1])
  })

  it('never goes past the edge of the page', () => {
    expect(shownPart({ page: 1, top: 0.001, bottom: 0.999 })).toEqual([0, 1])
  })
})

describe('layoutRows', () => {
  it('cuts each side of a row into strips, one per page, with a page line before each new page', () => {
    const { rows } = laid()
    expect(rows[1].before.strips.map((s) => [s.page, s.from, s.to, s.top, s.height])).toEqual([[0, 0.5, 1, 0, 200], [1, 0, 0.25, 200 + DIVIDER, 100]])
    expect(rows[1].before.dividers).toEqual([{ page: 1, top: 200 }])
    expect(rows[0].before.dividers).toEqual([{ page: 0, top: 0 }])
    expect(rows[2].before.dividers).toEqual([])
  })

  it('makes a row as tall as its taller side and stacks the rows', () => {
    const { rows, height } = laid()
    expect(rows.map((r) => [r.top, r.height])).toEqual([[0, 224], [224, 424], [648, 300]])
    expect(height).toBe(948)
  })

  it('leaves out the blank page margins, and shows a page without text whole', () => {
    const boxes = { before: [{ page: 1, top: 0.2, bottom: 0.6 }], after: [] }
    const { rows } = laid([row([0, 2], [0, 2])], 300, boxes)
    expect(rows[0].before.strips.map((s) => [s.page, round(s.from), round(s.to), round(s.height)])).toEqual([[0, 0.07, 0.93, 344], [1, 0, 1, 400]])
    expect(rows[0].after.strips.map((s) => [s.from, s.to])).toEqual([[0, 1], [0, 1]])
  })

  it('gives a side with no text no strips', () => {
    const { rows } = laid([row([0, 1], [0, 1]), row([1, 1], [1, 1.5], 3), row([1, 2], [1.5, 2])])
    expect(rows[1].before.strips).toEqual([])
    expect(rows[1].before.height).toBe(0)
  })

  it('scales the strips when zoomed, and not the page lines', () => {
    const { rows } = laid(ROWS, 600)
    expect(rows[1].before.strips.map((s) => [s.top, s.height])).toEqual([[0, 400], [400 + DIVIDER, 200]])
  })

  describe('gaps', () => {
    it('has none when both sides are equally tall', () => {
      const { rows } = laid()
      expect([rows[0].before.gap, rows[0].after.gap]).toEqual([null, null])
    })

    it('fills the older side of a change with an added gap where the newer side is taller', () => {
      const { rows } = laid()
      expect(rows[1].before.gap).toEqual({ kind: 'added', top: 324, height: 100 })
      expect(rows[1].after.gap).toBeNull()
    })

    it('fills the newer side of a change with a removed gap where the older side is taller', () => {
      const { rows } = laid([row([0, 1], [0, 0.5], 2), row([1, 2], [0.5, 2])])
      expect(rows[0].after.gap).toEqual({ kind: 'removed', top: 224, height: 200 })
    })

    it('leaves the gap plain in a row without a change', () => {
      expect(laid().rows[2].after.gap).toEqual({ kind: 'plain', top: 200, height: 100 })
    })

    it('leaves the gap plain when the sides differ by only a few pixels', () => {
      const { rows } = laid([row([0, 0.5], [0, 0.51], 1), row([0.5, 2], [0.51, 2])])
      expect(rows[0].before.gap?.kind).toBe('plain')
    })

    it('leaves the gap beside a reworded change plain, since its words are marked on the page', () => {
      const { rows } = laid([row([0, 0.5], [0, 1], 4), row([0.5, 2], [1, 2])], 300, NO_BOXES, new Map([[4, 'modified']]))
      expect(rows[0].before.gap).toEqual({ kind: 'plain', top: 224, height: 200 })
    })

    it('puts an added gap only on the older side, and a removed gap only on the newer side', () => {
      const { rows } = laid([row([0, 0.5], [0, 0.25], 1), row([0.5, 0.5], [0.25, 0.75], 2), row([0.5, 2], [0.75, 2])])
      expect(rows[0].after.gap?.kind).toBe('plain')
      expect(rows[1].before.gap?.kind).toBe('plain')
    })
  })
})

describe('rowsInView', () => {
  it('gives the rows on screen and a margin around them', () => {
    expect(rowsInView(laid(), 300, 100, 0)).toEqual({ first: 1, last: 1 })
    expect(rowsInView(laid(), 300, 100, 300)).toEqual({ first: 0, last: 2 })
  })

  it('gives none when there are no rows', () => {
    expect(rowsInView(laid([]), 0, 500, 100)).toEqual({ first: 0, last: -1 })
  })
})

describe('rowAt and pageAt', () => {
  it('finds the row at a height', () => {
    expect([rowAt(laid(), 0), rowAt(laid(), 230), rowAt(laid(), 5000)]).toEqual([0, 1, 2])
    expect(rowAt(laid([]), 10)).toBe(-1)
  })

  it('finds the page shown at a height on each side', () => {
    const layout = laid()
    expect([pageAt(layout, 'before', 100), pageAt(layout, 'before', 224 + 250)]).toEqual([0, 1])
    expect(pageAt(layout, 'after', 224 + 150)).toBe(0)
  })

  it('finds the page above a gap or a page line', () => {
    const layout = laid()
    expect(pageAt(layout, 'before', 224 + 380)).toBe(1) // in the added gap, below the strip of page 2
    expect(pageAt(layout, 'before', 224 + 210)).toBe(0) // on the line before page 2
  })

  it('finds the page above a side with no text', () => {
    const layout = laid([row([0, 1], [0, 1]), row([1, 1], [1, 1.5], 3), row([1, 2], [1.5, 2])])
    expect(pageAt(layout, 'before', layout.rows[1].top + 50)).toBe(0)
  })
})

describe('rowOfChange', () => {
  const rect = (page: number, y: number): HighlightRect => ({ page, x: 0.1, y, w: 0.2, h: 0.02, strong: true })
  const change = (id: number, before: HighlightRect | null, after: HighlightRect | null): Change => ({
    id,
    type: before && after ? 'modified' : before ? 'removed' : 'added',
    clause: null,
    parts: [],
    before: before && { page: before.page, text: '', rects: [before] },
    after: after && { page: after.page, text: '', rects: [after] },
    meaning: null,
    editKey: null,
  })

  it('is the row the change starts', () => {
    expect(rowOfChange(laid(), change(1, rect(1, 0.6), rect(1, 0.6)))).toEqual({ row: 1, y: 224 })
  })

  it('is the row holding the place of a change without a row of its own, on its newer side', () => {
    // Page 2, three quarters down: in the third row, a quarter page below its start.
    expect(rowOfChange(laid(), change(9, rect(1, 0.6), rect(2, 0.75)))).toEqual({ row: 2, y: 648 + 100 })
  })

  it('uses the older side of a change that only the older version has', () => {
    // Page 2, a tenth down: in the second row, below its strip of page 1 and the page line.
    const found = rowOfChange(laid(), change(9, rect(2, 0.1), null))
    expect(found?.row).toBe(1)
    expect(found?.y).toBeCloseTo(224 + 200 + DIVIDER + 40)
  })

  it('is none when there are no rows', () => {
    expect(rowOfChange(laid([]), change(1, rect(1, 0.6), rect(1, 0.6)))).toBeNull()
  })
})
