import { describe, expect, it } from 'vitest'
import { matchFile, type Candidate } from '../../../../src/features/guidelineTracking/matchFile'

const candidate = (id: string, name: string, over: Partial<Candidate> = {}): Candidate => ({ id, name, itemCount: 10, versionCount: 0, words: [], ...over })
const LIBRARY = [
  candidate('edpb', 'EDPB', { words: ['edpb', 'deceptive', 'dark patterns'] }),
  candidate('ico', 'UK_ICO', { words: ['age appropriate design', 'ico', 'childrens code'] }),
  candidate('child', '1.2 Malaysian ONSA-Child Protection Code', { words: ['child protection code'] }),
  candidate('risk-empty', 'Risk Mitigation Code', { words: ['risk mitigation code'], itemCount: 0 }),
  candidate('risk', 'Risk Mitigation Code', { words: ['risk mitigation code'], itemCount: 40 }),
  candidate('own', 'School Safety Handbook for Teachers'),
]

describe('matchFile', () => {
  it.each([
    ['edpb_03-2022_guidelines_on_deceptive_design_v2.pdf', 'edpb'],
    ['age-appropriate-design-a-code-of-practice.pdf', 'ico'],
    ['ONSA-Child-Protection-Code_1.pdf', 'child'],
    ['school_safety_handbook_2026.pdf', 'own'],
  ])('%s belongs to %s', (file, id) => expect(matchFile(file, LIBRARY)).toBe(id))

  it('prefers the guideline that has a checklist when two have the same name', () => {
    expect(matchFile('ONSA-Risk-Mitigation-Code_1.pdf', LIBRARY)).toBe('risk')
  })

  it('prefers one without a version over an equal one that has it', () => {
    const twins = [candidate('a', 'Risk Mitigation Code', { versionCount: 2 }), candidate('b', 'Risk Mitigation Code')]
    expect(matchFile('risk mitigation code.pdf', twins)).toBe('b')
  })

  it.each(['scan0001.pdf', 'code.pdf', 'political-economics.pdf'])('leaves %s to the admin', (file) => expect(matchFile(file, LIBRARY)).toBeNull())
})
