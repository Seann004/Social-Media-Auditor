import { describe, expect, it } from 'vitest'
import { clauseBody, isCovered } from '../../../../src/features/guidelineTracking/itemMatch.js'

const RULE = 'Services should remove reported content within 48 hours of the report.'

describe('clauseBody', () => {
  it('leaves out the headings above a clause and joins its wrapped lines', () => {
    expect(clauseBody('Reporting -> Removal time\nServices should remove\ncontent.')).toBe('Services should remove content.')
    expect(clauseBody(null)).toBe('')
  })
})

describe('isCovered', () => {
  it('is true when a question quotes the passage, however it is laid out', () => {
    expect(isCovered(RULE, [{ verbatimClauseText: 'Reporting -> Time\nServices should  remove reported\ncontent within 48 hours of the report.' }])).toBe(true)
  })
  it('is false for another rule, for a question without a quote, and for no questions', () => {
    expect(isCovered(RULE, [{ verbatimClauseText: 'Accounts of children are private by default.' }, { verbatimClauseText: null }])).toBe(false)
    expect(isCovered(RULE, [])).toBe(false)
  })
})
