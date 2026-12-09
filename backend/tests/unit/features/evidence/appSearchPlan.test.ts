import { describe, expect, it } from 'vitest'
import { searchPlanFor } from '../../../../src/features/evidence/appSearchPlan.js'
import type { AgentAccount } from '../../../../src/features/evidence/appTypes.js'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { APP_MAX_STEPS_PER_CHECK, APP_MAX_STEPS_WIDE_CHECK } from '../../../../src/features/evidence/config.js'

const item = (text: string): AssessItem => ({ id: 'i', guidelineId: 'g', category: 'Safety', name: null, text, helpText: null })
const TEEN: AgentAccount = { id: 'a1', label: 'Teen 15', ageGroup: 'under_18', age: 15, handles: [], loginKind: 'email' }
const ADULT: AgentAccount = { id: 'a2', label: 'Adult 30', ageGroup: 'adult', age: 30, handles: [], loginKind: 'email' }
const BOTH = [TEEN, ADULT]

describe('searchPlanFor', () => {
  it('a setting question gets the usual 15 steps', () => {
    const plan = searchPlanFor(item('Can a teen turn on a private account?'), BOTH)
    expect(plan).toMatchObject({ kind: 'setting', maxSteps: APP_MAX_STEPS_PER_CHECK, missingAccount: null })
    expect(APP_MAX_STEPS_PER_CHECK).toBe(15)
  })

  it('an action on content gets 25 steps and points to a post’s "…" menu', () => {
    const plan = searchPlanFor(item('Users can report a video, comment or account'), BOTH)
    expect(plan.kind).toBe('content_action')
    expect(plan.maxSteps).toBe(APP_MAX_STEPS_WIDE_CHECK)
    expect(APP_MAX_STEPS_WIDE_CHECK).toBe(25)
    expect(plan.places).toContain('"…"')
  })

  it('a question between people gets 25 steps', () => {
    const plan = searchPlanFor(item('Can an adult send a message to a teen?'), BOTH)
    expect(plan).toMatchObject({ kind: 'between_people', maxSteps: APP_MAX_STEPS_WIDE_CHECK, missingAccount: null })
  })

  it('a default question gets 15 steps', () => {
    const plan = searchPlanFor(item('Accounts of users under 16 are private by default'), BOTH)
    expect(plan).toMatchObject({ kind: 'default', maxSteps: APP_MAX_STEPS_PER_CHECK })
  })

  it('an item that fits two kinds gets the bigger budget and both kinds’ places', () => {
    const plan = searchPlanFor(item('Teens can report messages from strangers'), BOTH)
    expect(plan.maxSteps).toBe(APP_MAX_STEPS_WIDE_CHECK)
    expect(plan.places).toContain('"…"')
    expect(plan.places).toContain('Message')
  })

  it('a question between people with only a teen account notes the adult account it needs', () => {
    expect(searchPlanFor(item('Can an adult send a message to a teen?'), [TEEN]).missingAccount).toBe('needs an adult test account')
    expect(searchPlanFor(item('Can a teen turn on a private account?'), [TEEN]).missingAccount).toBeNull()
  })
})

describe('searchPlanFor: ordinary wording is not misread', () => {
  const kindOf = (text: string, accounts = BOTH) => searchPlanFor(item(text), accounts)

  it('"adult content" is not a question between people, and needs no adult account', () => {
    const plan = kindOf('Teens are protected from adult content', [TEEN])
    expect(plan.kind).not.toBe('between_people')
    expect(plan.missingAccount).toBeNull()
  })

  it('"the following", "contact details" and "Restricted Mode" are settings', () => {
    expect(kindOf('Teens can change the following privacy settings').kind).toBe('setting')
    expect(kindOf('Contact details of teens are hidden').kind).toBe('setting')
    expect(kindOf('Restricted Mode is available').kind).toBe('setting')
  })

  it('"activity reports" is not a reporting item', () => {
    expect(kindOf('Parents can see activity reports in Family Pairing').kind).not.toBe('content_action')
  })

  it('keeps the real cases', () => {
    expect(kindOf('Can an adult send a message to a teen?').kind).toBe('between_people')
    expect(kindOf('Users can report a video').kind).toBe('content_action')
    expect(kindOf('Can strangers follow a teen?').kind).toBe('between_people')
    expect(kindOf('Users can block an account').kind).toBe('content_action')
  })

  it('"defaults to" is a default item, as the existing default check says', () => {
    expect(kindOf('Messages defaults to friends only').kind).toBe('default')
  })
})
