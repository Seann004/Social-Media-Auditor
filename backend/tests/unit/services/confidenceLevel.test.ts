import { describe, expect, it } from 'vitest'
import { levelOf } from '../../../src/services/confidenceLevel.js'

describe('levelOf', () => {
  it('splits at 80% and 50%, and treats a missing score as low', () => {
    expect(levelOf(0.8)).toBe('high')
    expect(levelOf(0.79)).toBe('medium')
    expect(levelOf(0.5)).toBe('medium')
    expect(levelOf(0.49)).toBe('low')
    expect(levelOf(null)).toBe('low')
    expect(levelOf(Number.NaN)).toBe('low')
  })
})
