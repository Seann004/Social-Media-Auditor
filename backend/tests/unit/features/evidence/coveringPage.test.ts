import { describe, expect, it } from 'vitest'
import type { AppElement } from '../../../../src/features/evidence/appTypes.js'
import { wayPast } from '../../../../src/features/evidence/coveringPage.js'

const el = (role: string, name: string, over: Partial<AppElement> = {}): AppElement => ({ ref: name, role, name, tag: role, inputType: null, href: null, groupId: null, state: {}, contextText: '', ...over })
const HOME = el('link', 'Go to the feed')
const PROFILE = el('button', 'profile icon', { state: { opensPopup: true } })

describe('wayPast', () => {
  it('finds the one button that leads back to the app', () => {
    for (const name of ['Return for now', 'Not now', 'Maybe later', 'Skip', 'Close', 'Keep watching']) expect(wayPast({ elements: [HOME, PROFILE, el('button', name)] })).toBe(name)
  })

  it('presses nothing that agrees, allows, deletes or signs in', () => {
    for (const name of ['OK', 'Accept and close', 'Agree', 'Allow', 'Continue', 'Delete account', 'Log in', 'Close account', 'Skip and delete']) expect(wayPast({ elements: [HOME, el('button', name)] })).toBeNull()
  })

  it('leaves a page alone that has more on it, something to fill in, or two such buttons', () => {
    expect(wayPast({ elements: [...Array.from({ length: 6 }, (_, i) => el('link', `l${i}`)), el('button', 'Close')] })).toBeNull()
    expect(wayPast({ elements: [el('textbox', 'Your code'), el('button', 'Not now')] })).toBeNull()
    expect(wayPast({ elements: [el('button', 'Close'), el('button', 'Skip')] })).toBeNull()
    expect(wayPast({ elements: [] })).toBeNull()
  })
})
