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
}

export interface ChangeSide {
  /** From 1. */
  page: number
  text: string
  rects: readonly HighlightRect[]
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
}

/** The same text in both documents. A place is the page (from 0) plus how far down it, so 1.5 is halfway down page 2. */
export interface Anchor {
  before: number
  after: number
}

export interface Comparison {
  changes: readonly Change[]
  counts: Record<ChangeType, number>
  anchors: readonly Anchor[]
}
