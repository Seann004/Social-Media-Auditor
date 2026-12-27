import { describe, expect, it } from 'vitest'
import { matchCoverage } from '../../../../src/features/generator/coverage.js'
import type { Requirement } from '../../../../src/features/generator/requirements.js'

const req = (id: string): Requirement => ({
  id, section: 'S', reference: '', statement: `Statement ${id}.`, level: 'requirement', verbatimClauseText: '',
})
const three = [req('R1'), req('R2'), req('R3')]

describe('matchCoverage', () => {
  it('counts every requirement covered when each has one check', () => {
    expect(matchCoverage(three, [{ requirementId: 'R1' }, { requirementId: 'R2' }, { requirementId: 'R3' }])).toEqual({
      found: 3, withCheck: 3, without: [], several: [],
    })
  })

  it('lists a requirement without a check by its id and statement', () => {
    expect(matchCoverage(three, [{ requirementId: 'R1' }, { requirementId: 'R3' }])).toEqual({
      found: 3, withCheck: 2, without: [{ id: 'R2', statement: 'Statement R2.' }], several: [],
    })
  })

  it('counts a requirement with two checks once, and lists it under several', () => {
    expect(matchCoverage(three, [{ requirementId: 'R1' }, { requirementId: 'R1' }, { requirementId: 'R2' }, { requirementId: 'R3' }])).toEqual({
      found: 3, withCheck: 3, without: [], several: ['R1'],
    })
  })

  it('ignores a check with no requirement id', () => {
    expect(matchCoverage([req('R1')], [{}, { requirementId: 'R1' }])).toEqual({ found: 1, withCheck: 1, without: [], several: [] })
  })

  it('is all zero with no requirements', () => {
    expect(matchCoverage([], [{}])).toEqual({ found: 0, withCheck: 0, without: [], several: [] })
  })
})
