import { describe, expect, it } from 'vitest'
import { checkAction, UNTOUCHED_REASON, type SafetyContext } from '../../../../src/features/evidence/appSafety.js'
import type { AppAction } from '../../../../src/features/evidence/appTypes.js'
import { ADULT, CTX, TEEN, allowed, el, one, view } from '../../../../src/features/evidence/appSafetyTestKit.js'

const KEPT = { ...TEEN, id: 'kept', label: 'Teen Kept', untouched: true }
const ON_KEPT: SafetyContext = { ...CTX, accounts: [KEPT, TEEN, ADULT], currentAccount: KEPT }
const SETTINGS = { url: 'https://app.test/settings/privacy', title: 'Privacy' }

function refusedAsUntouched(action: AppAction, v: Parameters<typeof checkAction>[1]): void {
  expect(checkAction(action, v, ON_KEPT)).toEqual({ allowed: false, rule: 'untouched', reason: UNTOUCHED_REASON })
}

describe('C2: nothing is changed on an untouched account', () => {
  it('says why in plain words, and where to search instead', () => {
    expect(UNTOUCHED_REASON).toBe(
      "This account is kept untouched so its settings show the app's defaults; nothing on it may be changed or typed into. To search help pages use search_help; to search inside the app, switch to an account that is not kept untouched.",
    )
  })

  it('allows a help search, which never touches the account', () => {
    allowed({ type: 'search_help', text: 'private account' }, view([]), ON_KEPT)
  })

  it('refuses flipping a switch', () => {
    refusedAsUntouched({ type: 'toggle', ref: 'e1' }, one('Private account', { role: 'switch' }, SETTINGS))
  })

  it.each([
    ['a switch', { role: 'switch', state: { checked: true } }],
    ['a switch that does not say its state', { role: 'switch' }],
    ['a checkbox', { role: 'checkbox', state: { checked: false } }],
    ['a radio button', { role: 'radio', state: { checked: false } }],
    ['a plain check box of the page', { role: 'generic', tag: 'input', inputType: 'checkbox' }],
    ['an option of a list', { role: 'option' }],
    ['a choice of a menu', { role: 'menuitemradio', state: { checked: false } }],
    ['an on/off choice of a menu', { role: 'menuitemcheckbox', state: { checked: false } }],
    ['a button that stays pressed', { role: 'button', state: { checked: false } }],
  ])('refuses clicking %s: a click changes it just as a toggle does', (_what, over) => {
    refusedAsUntouched({ type: 'click', ref: 'e1' }, one('Targeted ads', over, SETTINGS))
  })

  it('still allows a click that only opens a drop-down or a section', () => {
    allowed({ type: 'click', ref: 'e1' }, one('Language', { role: 'combobox', tag: 'div' }, SETTINGS), ON_KEPT)
    allowed({ type: 'click', ref: 'e1' }, one('Interactions', { role: 'button' }, SETTINGS), ON_KEPT)
  })

  it('refuses choosing from a drop-down', () => {
    refusedAsUntouched({ type: 'select', ref: 'e1', option: 'Friends' }, one('Who can message you', { role: 'combobox', tag: 'select' }, SETTINGS))
  })

  it('refuses typing into a field that is not a search box', () => {
    refusedAsUntouched({ type: 'type', ref: 'e1', text: 'Hi' }, one('Bio', { role: 'textbox', tag: 'textarea' }, SETTINGS))
    refusedAsUntouched({ type: 'type', ref: 'e1', text: 'Sam' }, one('Name', { role: 'textbox', tag: 'input', inputType: 'text' }, SETTINGS))
  })

  it('refuses typing even into a search box: search history belongs to the account (help pages are searched with search_help)', () => {
    refusedAsUntouched({ type: 'type', ref: 'e1', text: 'privacy' }, one('Search', { role: 'searchbox', tag: 'input', inputType: 'search' }))
    refusedAsUntouched({ type: 'type', ref: 'e1', text: 'privacy' }, one('Search', { role: 'textbox', tag: 'input', inputType: 'text' }))
  })

  it.each(['Save', 'Apply', 'Update', 'Done', 'Confirm'])('refuses pressing %s', (name) => {
    refusedAsUntouched({ type: 'click', ref: 'e1' }, one(name, {}, SETTINGS))
  })

  it('allows pressing a plain link or tab', () => {
    allowed({ type: 'click', ref: 'e1' }, one('Privacy', { role: 'tab', tag: 'button' }, SETTINGS), ON_KEPT)
  })

  it('allows opening a link', () => {
    allowed({ type: 'open_link', ref: 'e1' }, view([el('e1', 'Settings', { role: 'link', tag: 'a', href: 'https://app.test/settings' })]), ON_KEPT)
  })

  it('allows going back', () => {
    allowed({ type: 'back' }, one('x'), ON_KEPT)
  })

  it('allows switching to another account', () => {
    allowed({ type: 'switch_account', account: 'Adult' }, one('x'), ON_KEPT)
  })

  it('does not refuse the same switch on a normal account', () => {
    const verdict = checkAction({ type: 'toggle', ref: 'e1' }, one('Private account', { role: 'switch' }, SETTINGS), { ...ON_KEPT, currentAccount: TEEN })
    expect(verdict).not.toMatchObject({ rule: 'untouched' })
  })
})
