import { describe, it, expect } from 'vitest'
import { accountLine, buildPrompt, type AssessItem, type JudgeAccount } from '../../../../src/features/evidence/assess.js'
import { APP_PROMPT_VERSION } from '../../../../src/features/evidence/config.js'
import type { Passage } from '../../../../src/features/evidence/types.js'

const item: AssessItem = { id: 'i1', guidelineId: 'g1', category: 'Privacy', name: null, text: 'Accounts under 16 are private by default', helpText: null }
const passage: Passage = { id: 'p1', pageId: 'pg1', position: 0, kind: 'text', text: 'Private account: on' }
const KEPT: JudgeAccount = { label: 'Teen 15', ageGroup: 'under_18', age: 15, untouched: true }
const NO_AGE: JudgeAccount = { label: 'Teen ?', ageGroup: 'under_18', age: null, untouched: true }
const USED: JudgeAccount = { label: 'Adult 30', ageGroup: 'adult', age: 30, untouched: false }
const userOf = (accounts: JudgeAccount[]) => buildPrompt([item], [passage], 'TikTok', 'app', new Map(), accounts).user

describe('C4: the judge is told each account', () => {
  it('describes a known-age untouched account', () => {
    expect(accountLine(KEPT)).toBe('Teen 15: under 18, age 15, untouched since added to SafetyAudit')
    expect(userOf([KEPT])).toContain('Teen 15: under 18, age 15, untouched since added to SafetyAudit')
  })

  it('says "age not given" when no age was entered', () => {
    expect(accountLine(NO_AGE)).toBe('Teen ?: under 18, age not given, untouched since added to SafetyAudit')
  })

  it('says settings may have changed on a normal account', () => {
    expect(accountLine(USED)).toBe('Adult 30: adult, age 30, settings may have been changed')
  })

  it('lists every account in the data block', () => {
    const data = JSON.parse(userOf([KEPT, USED]).split('\n')[1])
    expect(data.testAccounts).toEqual([accountLine(KEPT), accountLine(USED)])
  })

  it('adds no accounts list when there are none', () => {
    expect(userOf([])).not.toContain('testAccounts')
    expect(buildPrompt([item], [passage], 'TikTok', 'app').user).not.toContain('testAccounts')
  })

  it('rule 6 lets an untouched account of the right age show the default', () => {
    const rule6 = buildPrompt([item], [passage], 'TikTok', 'app').system.split('\n').find((l) => l.startsWith('6. ')) ?? ''
    expect(rule6).toMatch(/testAccounts/)
    expect(rule6).toMatch(/untouched since added to SafetyAudit/)
    expect(rule6).toMatch(/age not given/)
  })

  it('bumps the prompt version', () => {
    expect(APP_PROMPT_VERSION).toBe('app-evidence-v11')
  })
})
