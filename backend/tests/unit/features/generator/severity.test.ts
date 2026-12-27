import { describe, expect, it } from 'vitest'
import { readHarm, readLevel, severityFor } from '../../../../src/features/generator/severity.js'

/** Severity is worked out from two facts Claude reports about a check, never chosen by Claude. */
describe('severityFor', () => {
  it('gives critical to a requirement whose failure could directly harm a child', () => {
    expect(severityFor('requirement', true)).toBe('critical')
  })

  it('gives major to a requirement with no direct harm', () => {
    expect(severityFor('requirement', false)).toBe('major')
  })

  it('gives major to a recommendation whose failure could directly harm a child', () => {
    expect(severityFor('recommendation', true)).toBe('major')
  })

  it('gives minor to a recommendation with no direct harm', () => {
    expect(severityFor('recommendation', false)).toBe('minor')
  })

  it('gives major when both facts are missing', () => {
    expect(severityFor(null, null)).toBe('major')
  })

  it('counts a missing level as a requirement', () => {
    expect(severityFor(null, true)).toBe('critical')
  })

  it('counts missing harm as no harm', () => {
    expect(severityFor('recommendation', null)).toBe('minor')
  })
})

describe('readLevel', () => {
  it('reads requirement in any capitals and with punctuation', () => {
    expect(readLevel('requirement')).toBe('requirement')
    expect(readLevel('Requirement')).toBe('requirement')
    expect(readLevel(' requirement.')).toBe('requirement')
  })

  it('reads recommendation', () => {
    expect(readLevel('Recommendation')).toBe('recommendation')
  })

  it('cannot read other words, empty text, numbers or nothing', () => {
    expect(readLevel('good practice')).toBeNull()
    expect(readLevel('')).toBeNull()
    expect(readLevel(42)).toBeNull()
    expect(readLevel(undefined)).toBeNull()
  })
})

describe('readHarm', () => {
  it('reads harm from true and from yes or true in any capitals', () => {
    expect(readHarm(true)).toBe(true)
    expect(readHarm('yes')).toBe(true)
    expect(readHarm('True')).toBe(true)
    expect(readHarm('YES.')).toBe(true)
  })

  it('reads no harm from false and from no or false', () => {
    expect(readHarm(false)).toBe(false)
    expect(readHarm('no')).toBe(false)
    expect(readHarm('false')).toBe(false)
  })

  it('cannot read other words, numbers or nothing', () => {
    expect(readHarm('maybe')).toBeNull()
    expect(readHarm('constructor')).toBeNull()
    expect(readHarm(1)).toBeNull()
    expect(readHarm(null)).toBeNull()
    expect(readHarm(undefined)).toBeNull()
  })
})
