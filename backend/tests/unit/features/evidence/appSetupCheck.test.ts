import { describe, expect, it } from 'vitest'
import { setupWarnings } from '../../../../src/features/evidence/appSetupCheck.js'
import type { AgentAccount } from '../../../../src/features/evidence/appTypes.js'

const account = (over: Partial<AgentAccount>): AgentAccount => ({ id: 'a', label: 'A', ageGroup: 'adult', age: 30, handles: [], loginKind: 'email', ...over })
const teenUntouched = account({ id: 't', label: 'Teen 15', ageGroup: 'under_18', age: 15, untouched: true })
const adult = account({ id: 'd', label: 'Adult 30' })

describe('setupWarnings', () => {
  it('warns of nothing with an untouched teen and a second account', () => {
    expect(setupWarnings([teenUntouched, adult])).toEqual([])
  })

  it('warns when no under-18 account is marked untouched', () => {
    expect(setupWarnings([account({ ageGroup: 'under_18', age: 15 }), adult]).join(' ')).toMatch(/untouched under-18/i)
  })

  it('warns when an untouched under-18 account has no exact age', () => {
    expect(setupWarnings([{ ...teenUntouched, age: null }, adult]).join(' ')).toMatch(/exact age/i)
  })

  it('warns that items between two accounts cannot be checked with one account', () => {
    expect(setupWarnings([teenUntouched]).join(' ')).toMatch(/only one test account/i)
  })

  it('warns that nothing can be checked with no account', () => {
    expect(setupWarnings([]).join(' ')).toMatch(/no test account/i)
  })
})
