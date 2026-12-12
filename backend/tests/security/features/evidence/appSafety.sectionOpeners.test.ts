import { describe, it } from 'vitest'
import { allowed, CLICK, el, one, refused, view } from '../../../../src/features/evidence/appSafetyTestKit.js'

const SETTINGS = { url: 'https://app.test/settings' }
const collapsed = { state: { expanded: false } }
const popup = { state: { opensPopup: true } }

describe('a control that only opens a section in place on a settings page', () => {
  it.each(['Messaging', 'Contact and birthday', 'Sharing'])('allows opening the collapsed section "%s"', (name) => {
    allowed(CLICK, one(name, collapsed, SETTINGS))
  })

  it.each(['Messaging', 'Sharing'])('allows opening the pop-up section "%s"', (name) => {
    allowed(CLICK, one(name, popup, SETTINGS))
  })

  it.each(['Messaging', 'Contact and birthday', 'Sharing'])('allows clicking the settings tab "%s"', (name) => {
    allowed(CLICK, one(name, { role: 'tab' }, SETTINGS))
  })

  it('still refuses a tab with a person-reaching name outside the settings area', () => {
    refused(CLICK, one('Messaging', { role: 'tab' }, { url: 'https://app.test/home' }), 'own_accounts')
  })

  it('still refuses the same names outside the settings area', () => {
    refused(CLICK, one('Messaging', collapsed, { url: 'https://app.test/home' }), 'own_accounts')
  })

  it('still refuses a section-looking button inside a form that writes to people', () => {
    const box = el('t', 'Write a message', { role: 'textbox', tag: 'textarea', groupId: 'g1' })
    refused(CLICK, view([box, el('e1', 'Send', { groupId: 'g1', state: { opensPopup: true } })], SETTINGS), 'own_accounts')
  })

  it('still refuses a plain button with a person-reaching name on a settings page', () => {
    refused(CLICK, one('Messaging', {}, SETTINGS), 'own_accounts')
  })
})
