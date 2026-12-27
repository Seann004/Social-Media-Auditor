// Where each row of the lined-up view sits on screen. The server cuts both documents into rows between their lines
// (see AlignedRow); here each side of a row becomes strips of its pages, stacked, and the shorter side is filled with a gap.
import { placeOf } from './marks'
import { lastStartingBy, type PageSize } from './pageLayout'
import type { AlignedRow, Change, ChangeType, Side, Span, TextBox } from './types'

/** The line before each new page, in pixels. */
export const DIVIDER = 24
/** A gap smaller than this, in pixels, is spacing rather than missing text. */
export const MIN_GAP = 6
/** The middle of a page is never left out, so that pictures there are kept. */
const BODY_TOP = 0.08
const BODY_BOTTOM = 0.92
/** Room kept above the first line and below the last, as a fraction of the page. */
const PAD = 0.01
/** Pieces of a page thinner than this fraction are left out. */
const TINY = 1e-4
/** Sides closer than this, in pixels, are equally tall. */
const LEVEL = 0.5

const SIDES: readonly Side[] = ['before', 'after']

/** A stretch of one page, from and to as fractions of its height, placed in its row. */
export interface Strip {
  /** From 0. */
  page: number
  from: number
  to: number
  /** Pixels from the top of the row. */
  top: number
  height: number
}

/** The line before the first strip of a page. */
export interface Divider {
  /** From 0. */
  page: number
  /** Pixels from the top of the row. */
  top: number
}

/**
 * Added: opposite a passage only the newer version has. Removed: opposite one only the older version has. Plain: elsewhere,
 * such as beside reworded text, whose own words are marked, or where only the spacing differs.
 */
export type GapKind = 'added' | 'removed' | 'plain'

export interface Gap {
  kind: GapKind
  /** Pixels from the top of the row. */
  top: number
  height: number
}

export interface RowSide {
  span: Span
  strips: Strip[]
  dividers: Divider[]
  /** Of the strips and lines, without the gap. */
  height: number
  /** What fills the rest of the row below them, or null when this side is the taller. */
  gap: Gap | null
}

export interface LaidRow {
  changeId: number | null
  /** Pixels from the top of the view. */
  top: number
  height: number
  before: RowSide
  after: RowSide
}

export interface RowLayout {
  rows: LaidRow[]
  height: number
  /** Each page's height in pixels, per document. */
  pageHeights: Record<Side, number[]>
}

/** The part of a page to show: its text, with the blank margins above and below it left out. */
export function shownPart(box: TextBox | undefined): [number, number] {
  if (!box) return [0, 1]
  return [Math.max(0, Math.min(box.top, BODY_TOP) - PAD), Math.min(1, Math.max(box.bottom, BODY_BOTTOM) + PAD)]
}

function shownParts(boxes: readonly TextBox[], pageCount: number): [number, number][] {
  const byPage = new Map(boxes.map((box) => [box.page, box]))
  return Array.from({ length: pageCount }, (_, index) => shownPart(byPage.get(index + 1)))
}

/** The pieces of each page a span covers, inside the part of the page that is shown. */
function piecesOf(span: Span, shown: readonly [number, number][]): Omit<Strip, 'top' | 'height'>[] {
  const last = Math.min(shown.length - 1, Math.ceil(span.to) - 1)
  const pieces: Omit<Strip, 'top' | 'height'>[] = []
  for (let page = Math.max(0, Math.floor(span.from)); page <= last; page++) {
    const [top, bottom] = shown[page]
    const from = Math.max(top, span.from - page)
    const to = Math.min(bottom, span.to - page)
    if (to - from > TINY) pieces.push({ page, from, to })
  }
  return pieces
}

/** One side of a row: its strips stacked, with a line before each page not shown above. */
function sideOf(span: Span, shown: readonly [number, number][], heights: readonly number[], pageAbove: number): { side: Omit<RowSide, 'gap'>; lastPage: number } {
  const strips: Strip[] = []
  const dividers: Divider[] = []
  let y = 0
  let lastPage = pageAbove
  for (const piece of piecesOf(span, shown)) {
    if (piece.page !== lastPage) {
      dividers.push({ page: piece.page, top: y })
      y += DIVIDER
      lastPage = piece.page
    }
    const height = (piece.to - piece.from) * heights[piece.page]
    strips.push({ ...piece, top: y, height })
    y += height
  }
  return { side: { span, strips, dividers, height: y }, lastPage }
}

function gapOf(type: ChangeType | null, side: Side, sideHeight: number, rowHeight: number): Gap | null {
  const height = rowHeight - sideHeight
  if (height < LEVEL) return null
  const striped = height >= MIN_GAP && ((side === 'before' && type === 'added') || (side === 'after' && type === 'removed'))
  return { kind: striped ? (type as 'added' | 'removed') : 'plain', top: sideHeight, height }
}

/** Lays out the rows for pages shown `width` pixels wide. `types` says what each change in the rows is. */
export function layoutRows(
  rows: readonly AlignedRow[],
  textBoxes: Record<Side, readonly TextBox[]>,
  sizes: Record<Side, readonly PageSize[]>,
  width: number,
  types: ReadonlyMap<number, ChangeType>,
): RowLayout {
  const pageHeights = { before: sizes.before.map((s) => (width * s.height) / s.width), after: sizes.after.map((s) => (width * s.height) / s.width) }
  const shown = { before: shownParts(textBoxes.before, sizes.before.length), after: shownParts(textBoxes.after, sizes.after.length) }
  const pageAbove: Record<Side, number> = { before: -1, after: -1 }
  let top = 0
  const laid = rows.map((row): LaidRow => {
    const [before, after] = SIDES.map((side) => {
      const { side: laidSide, lastPage } = sideOf(row[side], shown[side], pageHeights[side], pageAbove[side])
      pageAbove[side] = lastPage
      return laidSide
    })
    const height = Math.max(before.height, after.height)
    const type = row.changeId === null ? null : (types.get(row.changeId) ?? null)
    const placed: LaidRow = {
      changeId: row.changeId,
      top,
      height,
      before: { ...before, gap: gapOf(type, 'before', before.height, height) },
      after: { ...after, gap: gapOf(type, 'after', after.height, height) },
    }
    top += height
    return placed
  })
  return { rows: laid, height: top, pageHeights }
}

/** The row at a height: the last that starts at or above it. -1 when there are no rows. */
export function rowAt(layout: RowLayout, y: number): number {
  const { rows } = layout
  return rows.length === 0 ? -1 : lastStartingBy(rows.length, (i) => rows[i].top, y)
}

/** The rows to draw: those on screen, and `margin` pixels more on each side, ready for the next scroll. */
export function rowsInView(layout: RowLayout, scrollTop: number, viewHeight: number, margin: number): { first: number; last: number } {
  if (layout.rows.length === 0) return { first: 0, last: -1 }
  return { first: rowAt(layout, scrollTop - margin), last: rowAt(layout, scrollTop + viewHeight + margin) }
}

/**
 * The heights between which to draw the strips of pages: the screen, and one more screen above and below it. It moves in
 * steps of half a screen, so that scrolling does not draw the view again at every pixel.
 */
export function drawingWindow(scrollTop: number, viewHeight: number): { from: number; to: number } {
  const step = Math.max(1, Math.round(viewHeight / 2))
  const start = Math.floor(scrollTop / step) * step
  return { from: start - viewHeight, to: start + step + 2 * viewHeight }
}

/** The page (from 0) shown at a height on one side: the last strip starting at or above it, also when the height is in a gap. */
export function pageAt(layout: RowLayout, side: Side, y: number): number {
  for (let index = rowAt(layout, y); index >= 0; index--) {
    const row = layout.rows[index]
    const { strips } = row[side]
    for (let s = strips.length - 1; s >= 0; s--) {
      if (row.top + strips[s].top <= y) return strips[s].page
    }
  }
  for (const row of layout.rows) {
    const first = row[side].strips[0]
    if (first) return first.page
  }
  return 0
}

/** The last row whose span on a side starts at or above a place: the row holding it. */
const rowHolding = (layout: RowLayout, side: Side, place: number): number =>
  lastStartingBy(layout.rows.length, (i) => layout.rows[i][side].span.from, place)

/** How far down a side of a row a place is. A place in a margin that is left out goes to the next strip. */
function yInSide(content: RowSide, place: number, heights: readonly number[]): number {
  const page = Math.floor(place)
  const at = place - page
  const strip = content.strips.find((s) => s.page === page && s.from <= at && at <= s.to)
  if (strip) return strip.top + (at - strip.from) * heights[page]
  const below = content.strips.find((s) => s.page > page || (s.page === page && s.from > at))
  return below ? below.top : content.height
}

/** The height of a place of one side. Null when there are no rows. */
export function yOfPlace(layout: RowLayout, side: Side, place: number): { row: number; y: number } | null {
  if (layout.rows.length === 0) return null
  const index = rowHolding(layout, side, place)
  const row = layout.rows[index]
  return { row: index, y: row.top + yInSide(row[side], place, layout.pageHeights[side]) }
}

/**
 * Where to look for a change: the row it starts. A change without a row of its own (a footnote, text that moved,
 * a second change on the same line) is in the row holding its place in the newer version, or the older if only that has it.
 * With `side`, where that version has it: text that moved is in two places.
 */
export function rowOfChange(layout: RowLayout, change: Change, side?: Side): { row: number; y: number } | null {
  const wanted: Side = side && change[side] ? side : change.after ? 'after' : 'before'
  const place = placeOf(change, wanted)
  const own = layout.rows.findIndex((r) => r.changeId === change.id)
  const holds = (span: Span) => place !== null && span.from <= place && place <= span.to
  if (own >= 0 && (!side || !change[side] || holds(layout.rows[own][side].span))) return { row: own, y: layout.rows[own].top }
  return place === null ? null : yOfPlace(layout, wanted, place)
}
