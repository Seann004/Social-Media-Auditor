import { describe, expect, it } from 'vitest'
import { formatAnswerOptions } from '../../../../src/features/audits/answerOptions'

describe('formatAnswerOptions', () => {
  it('turns slash-separated options into a dotted list', () => {
    expect(formatAnswerOptions('Yes/No/Partially')).toBe('Yes · No · Partially')
  })

  it('trims the spaces around each option', () => {
    expect(formatAnswerOptions('Yes - Prohibited/ Yes - Restricted/ No/ Partially')).toBe('Yes - Prohibited · Yes - Restricted · No · Partially')
  })

  it('reads options separated by " | " too, keeping N/A whole', () => {
    expect(formatAnswerOptions('Yes | Partially | No')).toBe('Yes · Partially · No')
    expect(formatAnswerOptions('Yes | Partially | No | N/A')).toBe('Yes · Partially · No · N/A')
  })

  it('gives nothing for blank, missing or slash-only text', () => {
    for (const raw of ['', '   ', undefined, '//', ' / ']) expect(formatAnswerOptions(raw)).toBeNull()
  })
})
