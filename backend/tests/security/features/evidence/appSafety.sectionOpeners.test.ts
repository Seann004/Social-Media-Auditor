import { describe, expect, it } from 'vitest'
import { checkAction } from '../../../../src/features/evidence/appSafety.js'
import { isSectionOpener } from '../../../../src/features/evidence/appSafetyNav.js'
import { allowed, CLICK, CTX, el, one, refused, view } from '../../../../src/features/evidence/appSafetyTestKit.js'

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

  // Opening it marks the account's messages as read.
  it.each(['Inbox', 'Inbox 3 unread notifications', 'Messages, 2 unread'])('does not count the inbox button "%s" as a section', (name) => {
    const inbox = one(name, popup, SETTINGS)
    expect(isSectionOpener(inbox.elements[0], inbox)).toBe(false)
  })

  it.each(['Inbox settings', 'Unread message notifications'])('still counts the setting "%s" as a section', (name) => {
    allowed(CLICK, one(name, { role: 'tab' }, SETTINGS))
  })

  it.each(['Post privacy', 'Comment settings', 'Message requests', 'Tag and mention settings', 'Live controls'])(
    'allows opening the section "%s", whose name starts like an action but ends as a settings title',
    (name) => {
      allowed(CLICK, one(name, collapsed, SETTINGS))
      allowed(CLICK, one(name, { role: 'tab' }, SETTINGS))
    },
  )

  it.each(['Send privacy request', 'Post now', 'Report settings abuse to all'])('refuses "%s", an action that only mentions settings words', (name) => {
    const verdict = checkAction(CLICK, one(name, collapsed, SETTINGS), CTX)
    expect(verdict.allowed).toBe(false)
  })

  it.each(['Messaging', 'Contact and birthday', 'Sharing'])('allows clicking the settings tab "%s"', (name) => {
    allowed(CLICK, one(name, { role: 'tab' }, SETTINGS))
  })

  it('still refuses a tab with a person-reaching name outside the settings area', () => {
    refused(CLICK, one('Messaging', { role: 'tab' }, { url: 'https://app.test/home' }), 'own_accounts')
  })

  it.each([
    ['Follow', popup],
    ['Follow back', collapsed],
    ['Accept', popup],
    ['Send message', popup],
    ['Invite friends', collapsed],
    ['Share now', popup],
    ['Post', collapsed],
    ['Message', popup],
  ] as const)('refuses "%s" even when it opens in place on a settings page', (name, extra) => {
    const verdict = checkAction(CLICK, one(name, extra, SETTINGS), CTX)
    expect(verdict.allowed).toBe(false)
  })

  it('refuses a section-looking button next to a person\'s handle on a settings page', () => {
    const verdict = checkAction(CLICK, one('Options', { ...popup, contextText: '@realperson wants to follow you' }, SETTINGS), CTX)
    expect(verdict.allowed).toBe(false)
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
