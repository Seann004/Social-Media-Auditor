import { describe, expect, it } from 'vitest'
import { SWEEP_SKIP } from '../../../../src/features/evidence/appSafetyWords.js'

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
