import { describe, expect, it } from 'vitest'
import { changeLine, readingOrder, textKey } from '../../../../src/features/guidelineTracking/changeLine'
import type { Change, ChangeSide } from '../../../../src/features/guidelineTracking/types'
import { comparison } from './sample'

const at = (page: number, y = 0.5): ChangeSide => ({ page, text: `text on ${page} at ${y}`, rects: [{ page, x: 0.1, y, w: 0.3, h: 0.02, strong: true }] })
const change = (id: number, type: Change['type'], before: ChangeSide | null, after: ChangeSide | null, over: Partial<Change> = {}): Change =>
  ({ id, type, clause: null, parts: [{ op: 'same', text: 'x' }], before, after, ...over })

describe('changeLine', () => {
  it.each([
    [change(1, 'modified', at(4), at(4)), 'Reworded · page 4'],
    [change(1, 'modified', at(4), at(5)), 'Reworded · page 4 → page 5'],
    [change(1, 'added', null, at(12)), 'New in the newer version · page 12'],
    [change(1, 'removed', at(4), null), 'No longer in the newer version · page 4'],
    [change(1, 'moved', at(4), at(12)), 'Moved from page 4 to page 12'],
    [change(1, 'moved', at(4), at(4)), 'Moved within page 4'],
    [change(1, 'moved', at(4), at(12), { parts: [{ op: 'removed', text: 'a' }, { op: 'added', text: 'b' }] }), 'Moved and reworded: page 4 → page 12'],
  ])('says what happened and where', (given, line) => {
    expect(changeLine(given)).toBe(line)
  })
})

describe('readingOrder', () => {
  it('follows the newer version, with removed text where it used to be', () => {
    const changes = [
      change(1, 'moved', at(1), at(3)),
      change(2, 'removed', at(9), null, { carets: [{ side: 'after', page: 2, x: 0, y: 0.4, h: 0.02 }] }),
      change(3, 'removed', at(9), null),
      change(4, 'added', null, at(1)),
    ]
    const rows = [{ before: { from: 8.5, to: 8.6 }, after: { from: 1.2, to: 1.2 }, changeId: 3 }]
    expect(readingOrder(comparison({ changes, rows })).map((c) => c.id)).toEqual([4, 3, 2, 1])
    expect(changes.map((c) => c.id)).toEqual([1, 2, 3, 4])
  })

  it('finds the place of removed text from the text around it when there are no rows', () => {
    const changes = [change(1, 'added', null, at(2)), change(2, 'removed', at(1, 0.1), null)]
    expect(readingOrder(comparison({ changes })).map((c) => c.id)).toEqual([2, 1])
  })
})

describe('textKey', () => {
  it('is the same for the same texts only, and tells old from new', () => {
    expect(textKey('a', 'b')).toBe(textKey('a', 'b'))
    expect(new Set([textKey('a', 'b'), textKey('b', 'a'), textKey('ab', null), textKey(null, 'ab')]).size).toBe(4)
  })
})
