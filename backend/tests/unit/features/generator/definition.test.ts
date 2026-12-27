import { describe, expect, it } from 'vitest'
import { CHECK_DEFINITION, FACT_DEFINITIONS } from '../../../../src/features/generator/definition.js'

const harmLine = (): string => {
  const line = FACT_DEFINITIONS.find((l) => l.startsWith('- directHarm:'))
  if (line === undefined) throw new Error('no directHarm line')
  return line
}

describe('the direct-harm definition', () => {
  it('defines direct harm as the exposure itself', () => {
    const line = harmLine()
    for (const part of [
      'true only when the failure itself puts a child in front of other people or content',
      'contact',
      'harmful or age-inappropriate content',
      'location visible to others',
      'safeguard',
      'detection',
      'reporting',
      'moderation',
      'enforcement',
      'is not direct harm',
      "the provider's own collection, use or sharing of data",
      'for both, directHarm is false',
    ]) {
      expect(line).toContain(part)
    }
  })

  it('names no guideline, company or platform', () => {
    for (const line of [...CHECK_DEFINITION, ...FACT_DEFINITIONS]) {
      for (const name of ['ICO', 'EDPB', 'GDPR', 'eSafety', 'ONSA', 'TikTok']) expect(line).not.toContain(name)
    }
  })
})
