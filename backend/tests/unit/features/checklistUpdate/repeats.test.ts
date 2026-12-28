import { describe, expect, it } from 'vitest'
import { findRepeats } from '../../../../src/features/checklistUpdate/repeats.js'
import type { Change } from '../../../../src/features/guidelineTracking/types.js'

const LONG = 'Self-explanatory URL: pages related to data protection settings or information should use a web address that clearly reflects their content for every user.'
const change = (id: number, after: string | null, before: string | null = null) =>
  ({ id, type: before === null ? 'added' : 'reworded', clause: null, before: before === null ? null : { text: before, page: 1, rects: [] }, after: after === null ? null : { text: after, page: id, rects: [] } }) as unknown as Change

describe('findRepeats', () => {
  it('points every later copy to the first one', () => {
    expect(findRepeats([change(1, LONG), change(2, 'Something else.'), change(3, LONG), change(4, `6.2 ${LONG.replace('Self-explanatory', 'Self explanatory')}`)])).toEqual(new Map([[3, 1], [4, 1]]))
  })

  it.each([
    ['a short sentence, which can mean another duty in another place', 'Services must do this every year.', 'Services must do this every year.'],
    ['another amount', `${LONG} At most 12 days.`, `${LONG} At most 24 days.`],
    ['an added "not"', LONG, LONG.replace('should use', 'should not use')],
  ])('leaves %s alone', (_, first, second) => {
    expect(findRepeats([change(1, first), change(2, second)]).size).toBe(0)
  })

  it('looks at added text only', () => {
    expect(findRepeats([change(1, LONG), change(2, LONG, 'Old words.'), change(3, null, LONG)]).size).toBe(0)
  })
})
