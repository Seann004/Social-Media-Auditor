import { describe, expect, it } from 'vitest'
import { buildPrompt, type AssessItem } from '../../../../src/features/evidence/assess.js'
import { CLAIM_CHECK_SYSTEM_PROMPT } from '../../../../src/features/evidence/claimCheck.js'
import { CLAIM_TYPES, PROOF_MODEL } from '../../../../src/features/evidence/proofModel.js'
import type { Passage } from '../../../../src/features/evidence/types.js'

const ITEM: AssessItem = { id: 'i1', guidelineId: 'g1', category: 'Safety', name: null, text: 'Can users report a post?', helpText: null }
const PASSAGE = { id: 'p1', pageId: 'pg', position: 1, kind: 'text', text: 'Report' } as Passage
const appSystem = () => buildPrompt([ITEM], [PASSAGE], 'Social', 'app').system

describe('the proof model, one definition of proof per kind of claim', () => {
  it('names the six claim types and the help-page basis', () => {
    expect(CLAIM_TYPES.map((c) => c.name)).toEqual([
      'exists or can be used',
      'current state of a setting',
      'default for an age group',
      'not offered to an age group',
      'does not exist',
      'observed behaviour',
      'help page',
    ])
  })

  it('gives each claim type a proof rule and a top confidence', () => {
    for (const c of CLAIM_TYPES) {
      expect(c.proof.length).toBeGreaterThan(20)
      expect(['high', 'medium']).toContain(c.topConfidence)
    }
  })

  it('is the same text in the judge prompt and in the second check', () => {
    expect(appSystem()).toContain(PROOF_MODEL)
    expect(CLAIM_CHECK_SYSTEM_PROMPT).toContain(PROOF_MODEL)
  })

  it('tells the second check that a control seen with the app\'s own words proves the feature exists', () => {
    expect(PROOF_MODEL).toMatch(/exists or can be used/)
    expect(PROOF_MODEL).toMatch(/never walked to the end/i)
  })

  it('is not in the prompt for help pages or code', () => {
    expect(buildPrompt([ITEM], [PASSAGE], 'Social', 'pages').system).not.toContain(PROOF_MODEL)
  })
})

describe('the proof model: a "no" stated on a page', () => {
  it('lets a page stating the feature is not there prove "does not exist"', () => {
    const doesNotExist = CLAIM_TYPES.find((c) => c.name === 'does not exist')
    expect(doesNotExist?.proof).toMatch(/page of the app stating that the feature is not there/)
  })

  it('answers "no", not "partially", when one shown case breaks a claim about all or every', () => {
    expect(PROOF_MODEL).toMatch(/all, every, none or never/)
    expect(PROOF_MODEL).toMatch(/one case a page shows that breaks it makes the answer "no", not "partially"/)
  })
})
