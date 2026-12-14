import { describe, expect, it } from 'vitest'
import { layoutPages, pagesInView, placeAt, yOf } from '../../../../src/features/guidelineTracking/pageLayout'

// Two portrait pages and a landscape one, 100 px wide with 10 px around each.
const layout = layoutPages([{ width: 50, height: 100 }, { width: 50, height: 100 }, { width: 100, height: 50 }], 100, 10)

describe('layoutPages', () => {
  it('stacks the pages at the given width, each in its own proportions', () => {
    expect(layout.pages).toEqual([
      { top: 10, width: 100, height: 200 },
      { top: 220, width: 100, height: 200 },
      { top: 430, width: 100, height: 50 },
    ])
    expect(layout.height).toBe(490)
  })
})

describe('placeAt and yOf', () => {
  it('turns a distance down the document into a page and how far down it', () => {
    expect(placeAt(layout, 110)).toBe(0.5)
    expect(placeAt(layout, 270)).toBe(1.25)
  })

  it('goes back to the same distance', () => {
    for (const y of [10, 110, 270, 455]) expect(yOf(layout, placeAt(layout, y))).toBeCloseTo(y, 1)
  })

  it('counts the space between two pages as the end of the first', () => {
    expect(placeAt(layout, 215)).toBeCloseTo(1, 2)
    expect(placeAt(layout, 215)).toBeLessThan(1)
  })

  it('stays inside the document', () => {
    expect(placeAt(layout, -50)).toBe(0)
    expect(Math.floor(placeAt(layout, 9999))).toBe(2)
    expect(yOf(layout, 99)).toBe(480)
    expect(yOf(layout, -1)).toBe(10)
  })

  it('answers for a document with no pages yet', () => {
    const empty = layoutPages([], 100, 10)
    expect(placeAt(empty, 50)).toBe(0)
    expect(yOf(empty, 2)).toBe(0)
    expect(pagesInView(empty, 0, 500)).toEqual({ first: 0, last: -1 })
  })
})

describe('pagesInView', () => {
  it('gives the pages on screen and one on each side', () => {
    expect(pagesInView(layout, 0, 100)).toEqual({ first: 0, last: 1 })
    expect(pagesInView(layout, 230, 50)).toEqual({ first: 0, last: 2 })
    expect(pagesInView(layout, 440, 40)).toEqual({ first: 1, last: 2 })
  })
})
