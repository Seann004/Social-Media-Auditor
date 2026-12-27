import { rounded } from './pdfText.js'
import type { AlignedRow, Line, PdfText, Rect, Side, TextBox } from './types.js'

// Cuts two versions of a document into rows that are shown side by side, so that the text after each cut starts
// level in both. Cuts fall between lines of text, never through one.

/** Where a document is cut: just above or just below the line that holds this box. */
export interface Edge {
  rect: Rect
  below: boolean
}

/** A cut through both documents. A null edge leaves that document where the last cut left it. */
export interface RowCut {
  before: Edge | null
  after: Edge | null
  /** The change that the row below this cut holds, or null for text that both documents share. */
  opens: number | null
}

/** Lines that overlap in height, such as two columns, a table row or lines set very close, which no cut may go through. */
interface Block {
  page: number
  top: number
  bottom: number
  /** Where the letters of its lowest line end, without the space a box leaves below them. */
  inkBottom: number
}

/** Room left below a block, so that the letters hanging below the line stay with it. */
const PAD = 0.003
/** The share of a line's box at its top and bottom that holds no letters: two lines overlap only past it. */
const LEADING = 0.2
/** Two places this close are the same. */
const SAME_PLACE = 1e-4

type Span = Pick<Line, 'page' | 'top' | 'bottom'>

/** Every line, and each line that only held the rest of a word broken at the end of the line before, which the text leaves out. */
function linesOf(doc: PdfText): Span[] {
  return doc.lines.flatMap((line) => [
    line,
    ...line.words
      .flatMap((word) => word.rects.slice(1))
      .filter((rect) => rect.page !== line.page || rect.y !== line.top)
      .map((rect) => ({ page: rect.page, top: rect.y, bottom: rect.y + rect.h })),
  ])
}

function blocksOf(doc: PdfText): Block[] {
  const lines = linesOf(doc).sort((a, b) => a.page - b.page || a.top - b.top)
  const blocks: Block[] = []
  for (const { page, top, bottom } of lines) {
    const inset = LEADING * (bottom - top)
    const open = blocks.at(-1)
    if (open && open.page === page && top + inset < open.inkBottom) {
      blocks[blocks.length - 1] = { ...open, bottom: Math.max(open.bottom, bottom), inkBottom: Math.max(open.inkBottom, bottom - inset) }
    } else {
      blocks.push({ page, top, bottom, inkBottom: bottom - inset })
    }
  }
  return blocks
}

/** The block that holds a box, or -1. Blocks are in page order and never overlap. */
function blockOf(blocks: readonly Block[], rect: Rect): number {
  const middle = rect.y + rect.h / 2
  let [low, high, found] = [0, blocks.length - 1, -1]
  while (low <= high) {
    const mid = (low + high) >> 1
    const b = blocks[mid]
    if (b.page < rect.page || (b.page === rect.page && b.top <= middle)) {
      found = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  const block = blocks[found]
  return block && block.page === rect.page && middle <= block.bottom ? found : -1
}

/** The place just below a block: the space and any picture after it go with the text that follows. */
function endOf(blocks: readonly Block[], i: number): number {
  const block = blocks[i]
  const next = blocks[i + 1]
  const roomy = block.bottom + PAD
  const cut = next && next.page === block.page && next.top < roomy ? (block.bottom + next.top) / 2 : roomy
  return rounded(block.page - 1 + Math.min(1, cut))
}

/**
 * The place just above a block. The space above it, and at the top of a page the rest of the page before, its page line
 * and its top margin, go with the text before, so that the text after a cut starts at once in both documents.
 */
function startOf(blocks: readonly Block[], i: number): number {
  const block = blocks[i]
  const prev = blocks[i - 1]
  const roomy = block.top - PAD
  const cut = prev && prev.page === block.page && prev.bottom > roomy ? (prev.bottom + block.top) / 2 : roomy
  return rounded(block.page - 1 + Math.max(0, cut))
}

function placeOf(blocks: readonly Block[], edge: Edge | null): number | null {
  if (!edge) return null
  const i = blockOf(blocks, edge.rect)
  if (i < 0) return null
  return edge.below ? endOf(blocks, i) : startOf(blocks, i)
}

/**
 * Rows from cuts in reading order. A cut that would go back up a document, as a second column or a footnote does,
 * stays where the last one was, and a row that would be empty on both sides is left out.
 */
export function alignRows(cuts: readonly RowCut[], before: PdfText, after: PdfText): AlignedRow[] {
  const blocks: Record<Side, Block[]> = { before: blocksOf(before), after: blocksOf(after) }
  const rows: AlignedRow[] = []
  let at: Record<Side, number> = { before: 0, after: 0 }
  let holds: number | null = null
  const moveTo = (next: Record<Side, number>) => {
    if (next.before - at.before <= SAME_PLACE && next.after - at.after <= SAME_PLACE) return
    rows.push({ before: { from: at.before, to: next.before }, after: { from: at.after, to: next.after }, changeId: holds })
    at = next
  }
  for (const cut of cuts) {
    const along = (side: Side) => Math.max(at[side], placeOf(blocks[side], cut[side]) ?? at[side])
    moveTo({ before: along('before'), after: along('after') })
    holds = cut.opens
  }
  moveTo({ before: Math.max(at.before, before.pageCount), after: Math.max(at.after, after.pageCount) })
  return rows
}

/** Where the text of each page starts and ends, so that a page can be shown without its blank margins. */
export function textBoxesOf(doc: PdfText): TextBox[] {
  const boxes = new Map<number, TextBox>()
  for (const { page, top, bottom } of linesOf(doc)) {
    const box = boxes.get(page)
    boxes.set(page, box ? { page, top: Math.min(box.top, top), bottom: Math.max(box.bottom, bottom) } : { page, top, bottom })
  }
  return [...boxes.values()].sort((a, b) => a.page - b.page).map((b) => ({ page: b.page, top: rounded(b.top), bottom: rounded(b.bottom) }))
}
