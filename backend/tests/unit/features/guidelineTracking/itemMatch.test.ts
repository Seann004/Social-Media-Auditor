import { describe, expect, it } from 'vitest'
import { clauseBody, covering } from '../../../../src/features/guidelineTracking/itemMatch.js'

const RULE = 'Services should remove reported content within 48 hours of the report.'

describe('clauseBody', () => {
  it('leaves out the headings above a clause and joins its wrapped lines', () => {
    expect(clauseBody('Reporting -> Removal time\nServices should remove\ncontent.')).toBe('Services should remove content.')
    expect(clauseBody(null)).toBe('')
  })
})

describe('covering', () => {
  it('finds the question when a question quotes the passage, however it is laid out', () => {
    const item = { verbatimClauseText: 'Reporting -> Time\nServices should  remove reported\ncontent within 48 hours of the report.' }
    expect(covering(RULE, [item])).toEqual([item])
  })
  it('finds none for another rule, for a question without a quote, and for no questions', () => {
    expect(covering(RULE, [{ verbatimClauseText: 'Accounts of children are private by default.' }, { verbatimClauseText: null }])).toEqual([])
    expect(covering(RULE, [])).toEqual([])
  })
  it('needs the whole passage, not a quote of its start', () => {
    expect(covering(RULE, [{ verbatimClauseText: 'Services should remove reported content' }])).toEqual([])
  })
})
