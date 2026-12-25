import { describe, expect, it } from 'vitest'
import { evidenceLabel } from '../../../../src/features/guidelines/evidenceSource'

describe('evidenceLabel', () => {
  it('names where the evidence is found', () => {
    expect(evidenceLabel('product')).toBe('On the product')
    expect(evidenceLabel('documents')).toBe('Needs company documents')
  })

  it('gives nothing for a blank, missing or unknown source', () => {
    for (const raw of [null, undefined, '', 'maybe']) expect(evidenceLabel(raw)).toBeNull()
  })
})
