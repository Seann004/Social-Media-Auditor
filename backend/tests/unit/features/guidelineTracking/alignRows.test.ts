import { describe, expect, it } from 'vitest'
import { alignRows, textBoxesOf, type Edge, type RowCut } from '../../../../src/features/guidelineTracking/alignRows.js'
import type { AlignedRow, Line, PdfText, Rect } from '../../../../src/features/guidelineTracking/types.js'

// Made-up page text, so that every place can be checked exactly. Each line is 0.02 of a page high.
const H = 0.02
const line = (page: number, top: number, x = 0.1, w = 0.6): Line => ({
  page,
  words: [{ text: `${page}@${top}`, key: `${page}@${top}`, rects: [{ page, x, y: top, w, h: H }] }],
  size: 0.015,
  top,
  bottom: top + H,
})
const doc = (pageCount: number, lines: Line[]): PdfText => ({ pageCount, lines })
const above = (l: Line): Edge => ({ rect: l.words[0].rects[0], below: false })
const below = (l: Line): Edge => ({ rect: l.words[0].rects[0], below: true })
const cut = (before: Edge | null, after: Edge | null, opens: number | null = null): RowCut => ({ before, after, opens })
const spans = (rows: readonly AlignedRow[]) => rows.map((r) => [r.before.from, r.before.to, r.after.from, r.after.to])

const [a1, a2, a3] = [line(1, 0.1), line(1, 0.2), line(1, 0.3)]
const A = doc(1, [a1, a2, a3])
const [b1, b2, b3] = [line(1, 0.1), line(1, 0.2), line(2, 0.1)]
const B = doc(2, [b1, b2, b3])

/** A line ending in a word broken across it and the next line. The next line held only the rest of the word, so it was left out. */
const REST: Rect = { page: 1, x: 0.1, y: 0.33, w: 0.05, h: H }
const broken: Line = { page: 1, words: [{ text: 'verified.', key: 'verified.', rects: [{ page: 1, x: 0.6, y: 0.3, w: 0.1, h: H }, REST] }], size: 0.015, top: 0.3, bottom: 0.3 + H }

describe('alignRows', () => {
  it('cuts both documents at the given places, with a row between each two cuts, from the start of each to its end', () => {
    expect(spans(alignRows([cut(above(a2), above(b2))], A, B))).toEqual([
      [0, 0.197, 0, 0.197],
      [0.197, 1, 0.197, 2],
    ])
  })

  it('cuts just above the line, for a cut above it, so that the text below the cut starts level, and just below the line, for a cut below it', () => {
    expect(spans(alignRows([cut(above(a2), above(b2))], A, B))[0]).toEqual([0, 0.197, 0, 0.197])
    expect(spans(alignRows([cut(below(a2), below(b2))], A, B))[0]).toEqual([0, 0.223, 0, 0.223])
  })

  it('cuts just above the first line of a page, so that the rest of the page before and the top of this one stay with the row above', () => {
    const rows = alignRows([cut(above(a1), above(b1)), cut(above(a3), above(b3))], A, B)
    expect(spans(rows)).toEqual([
      [0, 0.097, 0, 0.097],
      [0.097, 0.297, 0.097, 1.097],
      [0.297, 1, 1.097, 2],
    ])
  })

  it('never cuts through lines that share a height, such as two columns or a table row', () => {
    const left = line(1, 0.3, 0.1, 0.35)
    const right = line(1, 0.305, 0.55, 0.35)
    const twoColumns = doc(1, [line(1, 0.1), left, right, line(1, 0.4)])
    expect(spans(alignRows([cut(below(left), below(left))], twoColumns, twoColumns))[0]).toEqual([0, 0.328, 0, 0.328])
    expect(spans(alignRows([cut(above(right), above(right))], twoColumns, twoColumns))[0]).toEqual([0, 0.297, 0, 0.297])
  })

  it('cuts halfway between two lines set so close that their boxes touch', () => {
    const [first, second] = [line(1, 0.3), line(1, 0.318)]
    const tight = doc(1, [first, second])
    expect(spans(alignRows([cut(below(first), below(first))], tight, tight))[0]).toEqual([0, 0.319, 0, 0.319])
    expect(spans(alignRows([cut(above(second), above(second))], tight, tight))[0]).toEqual([0, 0.319, 0, 0.319])
  })

  it('cuts below the rest of a word broken at the end of a line, though the line it is on was left out', () => {
    const text = doc(1, [line(1, 0.1), broken, line(1, 0.4)])
    const end = { rect: REST, below: true }
    expect(spans(alignRows([cut(end, end)], text, text))[0]).toEqual([0, 0.353, 0, 0.353])
  })

  it('keeps a cut that would go back up the page where the last cut was, and leaves out the empty row', () => {
    const rows = alignRows([cut(below(a3), below(b2)), cut(above(a2), above(b1))], A, B)
    expect(spans(rows)).toEqual([
      [0, 0.323, 0, 0.223],
      [0.323, 1, 0.223, 2],
    ])
  })

  it('leaves a document where it was when a cut has no place in it, and keeps the row empty on that side', () => {
    const rows = alignRows([cut(below(a1), null), cut(below(a2), null, 3), cut(below(a3), null)], A, B)
    expect(spans(rows)).toEqual([
      [0, 0.123, 0, 0],
      [0.123, 0.223, 0, 0],
      [0.223, 0.323, 0, 0],
      [0.323, 1, 0, 2],
    ])
    expect(rows.map((r) => r.changeId)).toEqual([null, null, 3, null])
  })

  it('gives the row after a cut that starts a change to that change, and no change to the others', () => {
    const rows = alignRows([cut(above(a2), above(b2), 5), cut(below(a2), below(b2))], A, B)
    expect(rows.map((r) => r.changeId)).toEqual([null, 5, null])
    expect(spans(rows)[1]).toEqual([0.197, 0.223, 0.197, 0.223])
  })
})

describe('textBoxesOf', () => {
  it('gives each page with text the top of its first line and the bottom of its last, and leaves out pages without text', () => {
    const text = doc(3, [line(1, 0.5), line(1, 0.1), line(3, 0.2)])
    expect(textBoxesOf(text)).toEqual([
      { page: 1, top: 0.1, bottom: 0.52 },
      { page: 3, top: 0.2, bottom: 0.22 },
    ])
  })

  it('counts the rest of a word broken at the end of the last line', () => {
    expect(textBoxesOf(doc(1, [line(1, 0.1), broken]))).toEqual([{ page: 1, top: 0.1, bottom: 0.35 }])
  })
})
