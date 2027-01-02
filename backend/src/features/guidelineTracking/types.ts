/** A box on a page. `x`, `y`, `w` and `h` are fractions of the page's width and height, measured from its top left corner. */
export interface Rect {
  /** From 1. */
  page: number
  x: number
  y: number
  w: number
  h: number
}

export interface Word {
  /** As printed. */
  text: string
  /** As compared: quote marks, dashes and ligatures in one form, so a change of typeface is not a change of text. */
  key: string
  /** More than one when the word is split over two lines. */
  rects: readonly Rect[]
}

export interface Line {
  page: number
  words: readonly Word[]
  /** Letter height as a fraction of the page height. */
  size: number
  top: number
  bottom: number
}

export interface PdfText {
  pageCount: number
  lines: readonly Line[]
}

export type ChangeType = 'added' | 'removed' | 'modified' | 'moved'

export interface ChangePart {
  op: 'same' | 'added' | 'removed'
  text: string
}

export interface HighlightRect extends Rect {
  /** The changed words themselves, as opposed to the sentence around them. */
  strong: boolean
  /** Which changed bit of its sentence this is, from 0: the boxes and gap mark with the same number, on either side, belong together. */
  part?: number
}

export interface ChangeSide {
  /** From 1. */
  page: number
  text: string
  rects: readonly HighlightRect[]
}

export type Side = 'before' | 'after'

/** Where words that only the other document has belong: a thin upright line beside a word. Placed as a Rect is. */
export interface Caret {
  side: Side
  /** From 1. */
  page: number
  x: number
  y: number
  h: number
  /** The changed bit that is missing here (see HighlightRect). */
  part?: number
}

export interface Change {
  id: number
  type: ChangeType
  clause: string | null
  parts: readonly ChangePart[]
  /** Null for added text. */
  before: ChangeSide | null
  /** Null for removed text. */
  after: ChangeSide | null
  /** Where words that one document lacks would go in it. Empty when every changed word has a counterpart. */
  carets: readonly Caret[]
}

/** The same text in both documents. A place is the page (from 0) plus how far down it, so 1.5 is halfway down page 2. */
export interface Anchor {
  before: number
  after: number
}

/** A stretch of a document, between two places (see Anchor). */
export interface Span {
  from: number
  to: number
}

/** A stretch of each document, shown side by side so that the text after them starts level. */
export interface AlignedRow {
  before: Span
  after: Span
  /** The change it holds, or null for text both documents share. */
  changeId: number | null
}

/** Where a page's text starts and ends, as fractions of its height. */
export interface TextBox {
  /** From 1. */
  page: number
  top: number
  bottom: number
}

export interface Comparison {
  changes: readonly Change[]
  counts: Record<ChangeType, number>
  /** How much of the older text is still in its place, from 0 to 1. Low when the document was largely rewritten. */
  inPlace: number
  anchors: readonly Anchor[]
  /** Both documents cut into rows between their lines, in reading order, from start to end. */
  rows: readonly AlignedRow[]
  /** Pages without text are left out. */
  textBoxes: Record<Side, readonly TextBox[]>
}
