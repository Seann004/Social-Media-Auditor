import { describe, expect, it } from 'vitest'
import { markColour, marksOf, placeOf } from '../../../../src/features/guidelineTracking/marks'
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
  it('is red for old words, green for new ones and violet for text that moved', () => {
    expect(markColour({ type: 'modified', side: 'before' }, true)).toContain('rose')
    expect(markColour({ type: 'modified', side: 'after' }, true)).toContain('emerald')
    expect(markColour({ type: 'moved', side: 'after' }, false)).toContain('violet')
    expect(markColour({ type: 'modified', side: 'after' }, false)).toContain('amber')
  })
})
