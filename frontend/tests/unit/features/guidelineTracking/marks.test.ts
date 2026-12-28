import { describe, expect, it } from 'vitest'
import { barColour, caretColour, markColour, marginBars, marksOf, placeOf, spotIn, type Mark } from '../../../../src/features/guidelineTracking/marks'
import type { Caret, HighlightRect } from '../../../../src/features/guidelineTracking/types'
import { comparison } from './sample'

const [reworded, added, removed] = comparison().changes

describe('marksOf', () => {
  it('files each change under the page the server names, counted from 1', () => {
    const marks = marksOf([reworded, added, removed], 'after')
    expect([...marks.keys()]).toEqual([1, 2])
    expect(marks.get(2)?.map((m) => m.changeId)).toEqual([added.id])
  })

  it('marks a change that runs over two pages on both', () => {
    const rect = added.after!.rects[0]
    const long = { ...added, after: { ...added.after!, rects: [rect, { ...rect, page: 3 }] } }
    const marks = marksOf([long], 'after')
    expect(marks.get(2)?.[0].rects).toHaveLength(1)
    expect(marks.get(3)?.[0].rects).toHaveLength(1)
  })
})

describe('placeOf', () => {
  it('turns page 2, halfway down, into 1.5', () => {
    expect(placeOf(added, 'after')).toBe(1.5)
  })

  it('says when a document does not have the text', () => {
    expect(placeOf(added, 'before')).toBeNull()
  })
})

describe('markColour', () => {
  it('is red for old words, green for new ones and violet for text that moved, and never yellow', () => {
    expect(markColour({ type: 'modified', side: 'before' }, true)).toContain('rose')
    expect(markColour({ type: 'modified', side: 'after' }, true)).toContain('emerald')
    expect(markColour({ type: 'moved', side: 'after' }, false)).toContain('violet')
    for (const type of ['added', 'removed', 'modified', 'moved'] as const) {
      for (const side of ['before', 'after'] as const) expect(markColour({ type, side }, true)).not.toContain('amber')
    }
  })
})

describe('text that moved and was reworded', () => {
  it('has its changed words red and green, and the rest violet', () => {
    expect(markColour({ type: 'moved', side: 'before' }, true)).toContain('rose')
    expect(markColour({ type: 'moved', side: 'after' }, true)).toContain('emerald')
    expect(markColour({ type: 'moved', side: 'before' }, false)).toContain('violet')
  })
})

describe('spotIn', () => {
  it('finds a change by its text, over all its pages', () => {
    const rect = added.after!.rects[0]
    const long = { ...added, after: { ...added.after!, rects: [rect, { ...rect, page: 3, y: 0.25 }] } }
    expect(spotIn(marksOf([long], 'after'), added.id)).toEqual({ page: 2, from: 1.5, to: 2.27 })
  })
  it('finds it by its gap mark where the text is missing, or not at all', () => {
    const marks = marksOf([{ ...added, carets: [caret({ page: 2, y: 0.5 })] }], 'before')
    expect(spotIn(marks, added.id)).toEqual({ page: 2, from: 1.5, to: 1.52 })
    expect(spotIn(marks, 99)).toBeNull()
  })
})

describe('marginBars', () => {
  const box = (over: Partial<HighlightRect> = {}): HighlightRect => ({ page: 1, x: 0.1, y: 0.2, w: 0.3, h: 0.02, strong: true, ...over })
  const mark = (rects: HighlightRect[], over: Partial<Mark> = {}): Mark => ({ changeId: 7, type: 'modified', side: 'after', rects, carets: [], ...over })

  it('puts a bar beside each line with changed words', () => {
    const bars = marginBars([mark([box({ y: 0.2 }), box({ y: 0.25 })])])
    expect(bars.map((b) => [b.changeId, b.y])).toEqual([[7, 0.2], [7, 0.25]])
  })

  it('makes one bar of two changed bits on the same line', () => {
    const bars = marginBars([mark([box({ x: 0.1, y: 0.2 }), box({ x: 0.6, y: 0.201, h: 0.021 })])])
    expect(bars).toHaveLength(1)
    expect(bars[0].y).toBe(0.2)
    expect(bars[0].h).toBeCloseTo(0.022, 5)
  })

  it('gives no bar to a change without changed words', () => {
    expect(marginBars([mark([box({ strong: false })])])).toEqual([])
  })

  it('gives text that moved a bar on each of its lines', () => {
    const bars = marginBars([mark([box({ strong: false, y: 0.3 }), box({ strong: false, y: 0.33 })], { type: 'moved' })])
    expect(bars.map((b) => b.type)).toEqual(['moved', 'moved'])
  })

  it('colours a bar red on the older side, green on the newer and violet for text that moved', () => {
    expect(barColour({ type: 'modified', side: 'before' })).toContain('rose')
    expect(barColour({ type: 'added', side: 'after' })).toContain('emerald')
    expect(barColour({ type: 'moved', side: 'before' })).toContain('violet')
  })

  it('puts a bar beside the line of a gap mark, green in the older version and red in the newer', () => {
    const bars = marginBars([mark([], { side: 'before', carets: [caret({ y: 0.3 })] })])
    expect(bars).toEqual([{ changeId: 7, type: 'modified', side: 'before', y: 0.3, h: 0.02, isCaret: true }])
    expect(barColour(bars[0])).toContain('emerald')
    expect(barColour({ type: 'modified', side: 'after', isCaret: true })).toContain('rose')
  })

  it('does not add a second bar for a gap mark on a line that already has one for the change', () => {
    expect(marginBars([mark([box({ y: 0.3 })], { carets: [caret({ side: 'after', y: 0.301 })] })])).toHaveLength(1)
  })
})

const caret = (over: Partial<Caret> = {}): Caret => ({ side: 'before', page: 3, x: 0.4, y: 0.3, h: 0.02, ...over })

describe('gap marks', () => {
  it('files each gap mark under its page, also a page where it is the only sign of the change', () => {
    const marks = marksOf([{ ...reworded, carets: [caret()] }], 'before')
    expect([...marks.keys()]).toEqual([1, 3])
    expect(marks.get(3)).toEqual([{ changeId: reworded.id, type: 'modified', side: 'before', rects: [], carets: [caret()] }])
    expect(marks.get(1)?.[0].carets).toEqual([])
  })

  it('leaves out the gap marks of the other document', () => {
    expect([...marksOf([{ ...reworded, carets: [caret({ side: 'after' })] }], 'before').keys()]).toEqual([1])
  })

  it('works with a change from an older server, which has no gap marks', () => {
    expect(marksOf([reworded], 'before').get(1)?.[0].carets).toEqual([])
  })

  it('is green in the older version and red in the newer', () => {
    expect(caretColour('before')).toContain('emerald')
    expect(caretColour('after')).toContain('rose')
  })
})
