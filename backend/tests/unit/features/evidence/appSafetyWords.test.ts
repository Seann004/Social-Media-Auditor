import { describe, expect, it } from 'vitest'
import { GENERIC_LINK, SAFETY_PLACE, SWEEP_SKIP } from '../../../../src/features/evidence/appSafetyWords.js'

describe('SWEEP_SKIP: settings pages the sweep leaves out', () => {
  it.each([
    'Two-factor Auth', 'Two-factor authentication', '2FA', 'Security', 'Password', 'Change password', 'Development', 'Developer settings',
    'Import and export', 'Data export', 'Import', 'Invite people', 'Invites', 'Authorised apps', 'Authorized applications', 'Log out', 'Sign out',
  ])('skips "%s"', (name) => {
    expect(SWEEP_SKIP.test(name)).toBe(true)
  })

  it.each([
    'Privacy and reach', 'Preferences', 'Filters', 'Automated post deletion', 'Follows and followers', 'Account settings', 'Notifications',
    'Profile', 'Family pairing', 'Screen time', 'Content preferences', 'Safety',
  ])('keeps "%s"', (name) => {
    expect(SWEEP_SKIP.test(name)).toBe(false)
  })
})

describe('SAFETY_PLACE: whole link names of family and wellbeing places', () => {
  it.each(['Family Centre', 'Family Pairing', 'Parental controls', 'Supervision', 'Teen accounts', 'Digital Wellbeing', 'Screen time', 'Time limits', 'Safety Center'])(
    'is a place: "%s"',
    (name) => {
      expect(SAFETY_PLACE.test(name)).toBe(true)
    },
  )

  it.each(['#family', 'Family', 'Parenting tips', 'teen_life', 'Remove supervision', 'My family photos', 'Screen time is up 20% this week'])('is not a place: "%s"', (name) => {
    expect(SAFETY_PLACE.test(name)).toBe(false)
  })
})

describe('GENERIC_LINK: repeated links that name no place', () => {
  it.each(['Go there', 'Learn more', 'More', 'Back', 'See all', 'Help', 'View profile'])('is generic: "%s"', (name) => {
    expect(GENERIC_LINK.test(name)).toBe(true)
  })

  it.each(['Filters', 'Automated post deletion', 'Help centre', 'Back to the app'])('names a place: "%s"', (name) => {
    expect(GENERIC_LINK.test(name)).toBe(false)
  })
})
