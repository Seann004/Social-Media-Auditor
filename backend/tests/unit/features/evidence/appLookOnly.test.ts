import { describe, expect, it } from 'vitest'
import { isActingRequest } from '../../../../src/features/evidence/actingRequest.js'
import { dataRightsIn, nextInLook } from '../../../../src/features/evidence/appLookOnly.js'
import type { AppElement } from '../../../../src/features/evidence/appTypes.js'
import { control, view } from '../../../fixtures/appViews.js'

/** Which controls lead to the account-deletion and data-download screens, and which of theirs may be pressed to read on. */
const SETTINGS = { url: 'https://www.app.test/settings' }
const namesIn = (elements: AppElement[], over = SETTINGS): string[] => dataRightsIn(view(elements, over)).map((el) => el.name)
const button = (name: string, over: Partial<AppElement> = {}): AppElement => control('button', name, { groupId: null, ...over })

describe('the way to the deletion and download screens', () => {
  it.each([
    'Deactivate or delete account', 'Delete account', 'Delete your account', 'Account deletion', 'Account deletion and deactivation', 'Close my account',
    'Download your data', 'Download data', 'Request a copy of your data', 'Get a copy of your data', 'Download your information',
  ])('is found by the name "%s"', (name) => {
    expect(namesIn([button(name)])).toEqual([name])
  })

  it.each(['Delete', 'Delete everything', 'Delete all posts', 'Delete account now', 'Log out', 'Download the app', 'Delete my data', 'Data', 'Account information', 'Permanently delete account', 'Request data', 'Request your data', 'Export data'])(
    'is never "%s"',
    (name) => {
      expect(namesIn([button(name)])).toEqual([])
    },
  )

  it('is only taken on a settings page', () => {
    expect(namesIn([button('Delete account')], { url: 'https://www.app.test/home' })).toEqual([])
  })

  it.each(['/settings/download-data', '/settings/delete-account', '/settings/account/close'])('is not looked for on %s, where the button may be the last step', (path) => {
    expect(namesIn([button('Delete account'), button('Download your data')], { url: `https://www.app.test${path}` })).toEqual([])
  })

  it('is never a button of a form or dialog, which may be what sends it, nor one that is off', () => {
    expect(namesIn([button('Delete account', { groupId: 'g1' }), button('Download your data', { state: { disabled: true } })])).toEqual([])
  })

  it.each(['https://other.test/settings/delete', '/settings/delete?confirm=1', '/api/delete', '/logout', '/account/close', '/account/export', '/settings/account/deactivate?now=1'])('is never a link to %s', (href) => {
    expect(namesIn([control('link', 'Delete account', { groupId: null, href })])).toEqual([])
  })

  it('may be a link to a settings page', () => {
    expect(namesIn([control('link', 'Delete account', { groupId: null, href: '/settings/delete-account' })])).toEqual(['Delete account'])
  })
})

describe('the button that reads on', () => {
  const nextName = (elements: AppElement[], over = {}): string | null => nextInLook(view(elements, { ...SETTINGS, ...over }))?.name ?? null

  it.each(['Continue', 'Next', ' continue '])('is "%s"', (name) => {
    expect(nextName([button(name, { groupId: 'g1' })])).toBe(name)
  })

  it.each(['Delete account', 'Delete', 'Deactivate', 'Confirm', 'Submit', 'Request data', 'Send code', 'Continue to delete', 'Continue and delete', 'OK', 'Done'])('is never "%s"', (name) => {
    expect(nextName([button(name, { groupId: 'g1' })])).toBeNull()
  })

  it('is not pressed when it is off', () => {
    expect(nextName([button('Continue', { state: { disabled: true } })])).toBeNull()
  })

  it('is not pressed where the app asks for a password or a code', () => {
    expect(nextName([button('Continue')], { hasPasswordField: true })).toBeNull()
    expect(nextName([button('Continue'), control('textbox', 'Enter 6-digit code')])).toBeNull()
    expect(nextName([button('Continue'), button('Send code')])).toBeNull()
  })

  it('is not pressed when two could be meant', () => {
    expect(nextName([button('Continue', { groupId: 'g1' }), button('Continue', { groupId: 'g2' })])).toBeNull()
  })
})

describe('what a page may not send while it is only looked at', () => {
  const acts = (method: string, url: string, type = 'fetch'): boolean => isActingRequest({ method, url, type })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('is every %s', (method) => {
    expect(acts(method, 'https://www.app.test/anything')).toBe(true)
    expect(acts(method, 'https://elsewhere.test/log', 'ping')).toBe(true)
  })

  it.each(['/api/account/delete', '/passport/send_code', '/api/v1/deactivateAccount', '/api/data?action=request_download', '/verify', '/logout', '/api/user/data/download', '/api/account/close', '/api/gdpr/start', '/api/otp', '/api/archive/generate'])('is a GET of %s by a script', (path) => {
    expect(acts('GET', `https://www.app.test${path}`)).toBe(true)
  })

  it('is a page whose address acts, and not the one that only names deletion', () => {
    expect(acts('GET', 'https://www.app.test/settings/delete/confirm', 'document')).toBe(true)
    expect(acts('GET', 'https://www.app.test/settings/delete?confirm=1', 'document')).toBe(true)
    expect(acts('GET', 'https://www.app.test/settings/delete-account', 'document')).toBe(false)
    expect(acts('GET', 'https://www.app.test/account/close', 'document')).toBe(true)
    expect(acts('GET', 'https://www.app.test/settings/account/deactivate?now=1', 'document')).toBe(true)
  })

  it('is not what draws the page', () => {
    expect(acts('GET', 'https://cdn.test/delete-account.js', 'script')).toBe(false)
    expect(acts('GET', 'https://cdn.test/confirm.css', 'stylesheet')).toBe(false)
    expect(acts('GET', 'https://www.app.test/api/settings?country_code=MY')).toBe(false)
  })
})
