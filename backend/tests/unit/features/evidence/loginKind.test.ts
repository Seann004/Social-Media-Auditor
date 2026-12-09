import { describe, expect, it } from 'vitest'
import { loginKindOf } from '../../../../src/features/evidence/loginKind.js'

describe('loginKindOf', () => {
  it('an address with an @ and a domain is an email', () => {
    expect(loginKindOf('teen.login@example.test')).toBe('email')
  })

  it.each(['+60 12-345 6789', '0123456789', '(012) 345-6789'])('%s is a phone number', (name) => {
    expect(loginKindOf(name)).toBe('phone')
  })

  it.each(['dennistesting', 'dennis.testing_1'])('%s is a username', (name) => {
    expect(loginKindOf(name)).toBe('username')
  })

  it.each(['', '   '])('an empty name (%j) counts as a username, the safest guess', (name) => {
    expect(loginKindOf(name)).toBe('username')
  })
})
