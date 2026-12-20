import { describe, expect, it } from 'vitest'
import { markUnfoundQuotes } from '../../../../src/features/generator/quoteCheck.js'
import { costUsd } from '../../../../src/features/generator/config.js'

const DOC = 'Article 5. Providers must verify the age of every user.'

describe('markUnfoundQuotes', () => {
  it('marks a quote that is in the document as found', () => {
    const [item] = markUnfoundQuotes([{ verbatimClauseText: 'must verify the age of every user' }], DOC)
    expect(item.quoteFound).toBe(true)
  })

  it('finds a quote whose words were broken across lines', () => {
    const doc = 'Article 5. Providers must verify the\n  age of every   user.'
    const [item] = markUnfoundQuotes([{ verbatimClauseText: 'must verify the age of every user' }], doc)
    expect(item.quoteFound).toBe(true)
  })

  it('marks a reworded quote as not found', () => {
    const [item] = markUnfoundQuotes([{ verbatimClauseText: 'must check the age of all users' }], DOC)
    expect(item.quoteFound).toBe(false)
  })

  it('marks an empty quote as not found', () => {
    const [item] = markUnfoundQuotes([{ verbatimClauseText: '' }], DOC)
    expect(item.quoteFound).toBe(false)
  })

  it('returns new objects and leaves the input unchanged', () => {
    const input = [{ id: 'a', verbatimClauseText: 'must verify the age of every user' }]
    const copy = structuredClone(input)
    const out = markUnfoundQuotes(input, DOC)
    expect(input).toEqual(copy)
    expect(out[0]).not.toBe(input[0])
    expect(out[0]).toEqual({ ...input[0], quoteFound: true })
  })
})

describe('costUsd', () => {
  it('prices 53,000 tokens in and 21,000 out at Sonnet 5.5 rates', () => {
    expect(costUsd(53_000, 21_000)).toBe(0.316)
  })
})
