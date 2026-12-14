import { describe, expect, it } from 'vitest'
import { matchingPlace } from '../../../../src/features/guidelineTracking/scrollSync'

// Half a page was added near the start of the new document.
const anchors = [{ before: 0.2, after: 0.2 }, { before: 0.4, after: 0.9 }, { before: 1.4, after: 1.9 }]
const pages = { before: 3, after: 4 }

describe('matchingPlace', () => {
  it('gives the same text in the other document', () => {
    expect(matchingPlace(anchors, pages, 'before', 0.4)).toBeCloseTo(0.9)
    expect(matchingPlace(anchors, pages, 'after', 0.9)).toBeCloseTo(0.4)
  })

  it('moves evenly between two texts that match', () => {
    expect(matchingPlace(anchors, pages, 'before', 0.9)).toBeCloseTo(1.4)
    expect(matchingPlace(anchors, pages, 'after', 0.55)).toBeCloseTo(0.3)
  })

  it('reaches both ends together', () => {
    expect(matchingPlace(anchors, pages, 'before', 0)).toBe(0)
    expect(matchingPlace(anchors, pages, 'before', 3)).toBe(4)
    expect(matchingPlace(anchors, pages, 'after', 4)).toBe(3)
  })

  it('goes by proportion when the documents share no text', () => {
    expect(matchingPlace([], { before: 2, after: 4 }, 'before', 1)).toBe(2)
  })

  it('never divides by nothing when two matching texts are at one height', () => {
    const level = [{ before: 0.5, after: 0.5 }, { before: 0.5, after: 0.8 }]
    expect(Number.isFinite(matchingPlace(level, pages, 'before', 0.5))).toBe(true)
  })
})
