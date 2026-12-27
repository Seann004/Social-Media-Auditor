import { describe, expect, it } from 'vitest'
import { meaningByRules } from '../../../../src/features/guidelineTracking/meaning.js'
import type { ChangeType } from '../../../../src/features/guidelineTracking/types.js'

const side = (text: string | null) => (text === null ? null : { page: 1, text, rects: [] })
const change = (type: ChangeType, before: string | null, after: string | null) => ({ type, before: side(before), after: side(after) })
const reworded = (before: string, after: string) => meaningByRules(change('modified', before, after))
const direction = (before: string, after: string) => reworded(before, after)?.direction ?? null

describe('a rule whose force changed', () => {
  it.each([
    ['Services should verify age.', 'Services must verify age.', 'stricter'],
    ['Services must verify age.', 'Services should verify age.', 'looser'],
    ['Services may verify age.', 'Services shall verify age.', 'stricter'],
    ['Services are encouraged to verify age.', 'Services are required to verify age.', 'stricter'],
    ['Services must verify age.', 'Services need not verify age.', 'looser'],
    ['Services should not profile children.', 'Services must not profile children.', 'stricter'],
    ['Services may profile children.', 'Services must not profile children.', 'stricter'],
    ['Services must not profile children.', 'Services may profile children.', 'looser'],
    ['Services shall verify age.', 'Services must verify age.', 'same'],
    ['Services must profile children.', 'Services must not profile children.', 'different'],
    ['Services shall be required to verify age.', 'Services shall not be required to verify age.', 'looser'],
    ['Services are required to verify age.', 'Services are no longer required to verify age.', 'looser'],
  ])('%s -> %s: %s', (before, after, expected) => expect(direction(before, after)).toBe(expected))

  it('says why, with the words themselves', () => {
    const meaning = reworded('Services should verify age.', 'Services must verify age.')
    expect(meaning).toMatchObject({ by: 'rules', reason: expect.stringMatching(/"should" became "must"/) })
  })
})

describe('a limit that changed', () => {
  it.each([
    ['Remove it within 48 hours.', 'Remove it within 24 hours.', 'stricter'],
    ['Remove it within 24 hours.', 'Remove it within 2 days.', 'looser'],
    ['Remove it within seven days.', 'Remove it within 24 hours.', 'stricter'],
    ['Review it at least once every 24 months.', 'Review it at least once every 12 months.', 'stricter'],
    ['Keep records for at least 6 months.', 'Keep records for at least 1 year.', 'stricter'],
    ['Children under 13 must have a private account.', 'Children under 16 must have a private account.', 'stricter'],
    ['Protect users under the age of 18.', 'Protect users under the age of 16.', 'looser'],
    ['Only users aged 13 or over may register.', 'Only users aged 16 or over may register.', 'stricter'],
    ['Data must not be kept for more than 90 days.', 'Data must not be kept for more than 30 days.', 'stricter'],
    ['A fine not exceeding RM 500,000 applies.', 'A fine not exceeding RM 1,000,000 applies.', 'stricter'],
    ['Remove illegal content within 48 hours or face a fine.', 'Remove illegal content within 24 hours or face a fine.', 'stricter'],
    ['Pay the fine within 30 days.', 'Pay the fine within 14 days.', 'stricter'],
    ['Imprisonment for a term not exceeding 5 years applies.', 'Imprisonment for a term not exceeding 10 years applies.', 'stricter'],
    ['See section 4.2 for details.', 'See section 5.1 for details.', 'same'],
  ])('%s -> %s: %s', (before, after, expected) => expect(direction(before, after)).toBe(expected))

  it('adds both up, and says so when they pull apart', () => {
    expect(direction('Services should reply within 48 hours.', 'Services must reply within 24 hours.')).toBe('stricter')
    expect(direction('Services should reply within 24 hours.', 'Services must reply within 48 hours.')).toBe('different')
  })
})

describe('what the rules leave alone', () => {
  it.each([
    ['other words changed too', 'Services should verify age.', 'Platforms must estimate age.'],
    ['an exception turns a limit around', 'Except for children under 13, accounts are private.', 'Except for children under 16, accounts are private.'],
    ['a number without a known role', 'The code has 15 standards.', 'The code has 16 standards.'],
    ['a year', 'Published in 2024.', 'Published in 2025.'],
    ['a size that decides who the rule is for', 'Platforms with at least 8 million users must hold a licence.', 'Platforms with at least 10 million users must hold a licence.'],
    ['a limit on people, not on the service', 'A licence is needed by services with no more than 50 employees.', 'A licence is needed by services with no more than 20 employees.'],
    ['an age that gives permission', 'Users under 13 may use the service.', 'Users under 16 may use the service.'],
    ['a time that a user has', 'Users must be allowed to appeal within 6 months.', 'Users must be allowed to appeal within 3 months.'],
    ['a deadline for the user', 'Users must appeal within 6 months.', 'Users must appeal within 3 months.'],
    ['notice given before something', 'Tell users no later than 30 days before changes take effect.', 'Tell users no later than 14 days before changes take effect.'],
    ['nobody as the subject', 'No provider shall share the data of a child.', 'No provider may share the data of a child.'],
    ['"may only" is a limit, not a permission', 'Services may only share data with consent.', 'Services must only share data with consent.'],
    ['a comparison sign', 'Protect children < 13.', 'Protect children > 13.'],
    ['another currency', 'A fee of $5,000 applies.', 'A fee of €5,000 applies.'],
    ['different kinds of day', 'Reply within 5 days.', 'Reply within 5 working days.'],
  ])('%s', (_why, before, after) => expect(reworded(before, after)).toBeNull())
})

describe('text that came, went or moved', () => {
  it('counts a new requirement as stricter and a deleted one as looser', () => {
    expect(meaningByRules(change('added', null, 'Services must publish a report.'))).toMatchObject({ direction: 'stricter', reason: expect.stringMatching(/new requirement/i) })
    expect(meaningByRules(change('removed', 'Services should publish a report.', null))).toMatchObject({ direction: 'looser', reason: expect.stringMatching(/recommendation/i) })
  })
  it('does not guess about text without a duty, or with a way out', () => {
    expect(meaningByRules(change('added', null, 'This part explains the terms.'))).toBeNull()
    expect(meaningByRules(change('added', null, 'Small services need not publish a report, but others must.'))).toBeNull()
    expect(meaningByRules(change('removed', 'Services must do so unless exempt.', null))).toBeNull()
  })
  it.each([
    'Providers shall not be required to verify the age of each user.',
    'Providers no longer have to publish a report.',
    'No provider is required to publish a report.',
    'A provider shall not be liable for content it did not see.',
    'Children cannot always judge how their data is used.',
    'Users who need to reset their password can ask for help.',
    'Parents may not know what their child sees.',
    '(a) any terms used in this Code shall have the same meaning as provided for in the Online Safety Act 2025;',
    'The following terms used in this Code shall have the stated meaning:',
    'A reference to a section shall be construed as a reference to a section of the Act.',
    'This Code shall come into operation on 1 January 2026.',
    'Words in the singular shall be deemed to include the plural.',
    'This Code shall be read together with the Act.',
  ])('takes no new requirement from: %s', (text) => {
    expect(meaningByRules(change('added', null, text))).toBeNull()
    expect(meaningByRules(change('removed', text, null))).toBeNull()
  })
  it('still knows a requirement with a limit in it', () => {
    expect(meaningByRules(change('added', null, 'Services must publish a report no later than 30 June.'))?.direction).toBe('stricter')
    expect(meaningByRules(change('added', null, 'Services must not profile children.'))?.direction).toBe('stricter')
  })
  it.each(['3. AGE VERIFICATION', '2. OBJECTIVE AND SCOPE OF THIS CODE', 'MALAYSIAN COMMUNICATIONS AND MULTIMEDIA COMMISSION', 'PART II: CHILDREN’S PRIVACY'])(
    'takes a heading for a heading, not for a rule: %s', (text) => {
      expect(meaningByRules(change('added', null, text))).toMatchObject({ direction: 'same', by: 'rules', reason: expect.stringMatching(/heading was added/i) })
      expect(meaningByRules(change('removed', text, null))).toMatchObject({ direction: 'same', reason: expect.stringMatching(/heading was deleted/i) })
    })
  it.each(['NO CHILDREN', 'CHILDREN UNDER 13 YEARS', 'DO NOT PROFILE CHILDREN', 'PROVIDERS MUST VERIFY AGE', '(a) OBSCENE CONTENT;', 'Harassment', '3.2', 'ADULTS ONLY'])(
    'does not call this a heading: %s', (text) => {
      expect(meaningByRules(change('added', null, text))?.reason ?? '').not.toMatch(/heading/i)
    })
  it('sees no new meaning in a move, or in punctuation and capitals', () => {
    expect(meaningByRules(change('moved', 'Accounts are private.', 'Accounts are private.'))?.direction).toBe('same')
    expect(meaningByRules(change('moved', '4.2 Accounts are private.', '9.2 Accounts are private.'))).toMatchObject({ direction: 'same', reason: expect.stringContaining('moved') })
    expect(direction('Services must verify, age', 'services must verify age.')).toBe('same')
  })

  it('weighs moved text whose words changed too', () => {
    const [old, now] = ['4.2 Services must keep reports for at least 12 months.', '9.2 Services must keep reports for at least 24 months.']
    expect(meaningByRules(change('moved', old, now))?.direction).toBe('stricter')
    expect(meaningByRules(change('moved', old, '9.2 Services may delete reports when a parent asks.'))).toBeNull()
  })
})

describe('split words', () => {
  it('sees no new meaning in a word that is only split or joined differently', () => {
    expect(direction('Services should follow the recom- mendations on sign-up.', 'Services should follow the recommendations on sign up.')).toBe('same')
    expect(direction('Users under 1 8 are asked first by the provider.', 'Users under 18 are asked first by the provider.')).not.toBe('same')
  })
})
