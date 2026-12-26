import { describe, expect, it } from 'vitest'
import { looksSignedIn, recordConnection, showsSignInForm, signInOffers } from '../../../../src/features/evidence/appConnection.js'
import type { AppElement, AppView } from '../../../../src/features/evidence/appTypes.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'

/** Whether an account is signed in is read from two pages: the app's start page as a visitor sees it, and as the account does. */

let refs = 0
function control(role: string, name: string, extra: Partial<AppElement> = {}): AppElement {
  refs += 1
  return { ref: `e${refs}`, role, name, tag: role === 'link' ? 'a' : 'button', inputType: null, href: null, groupId: null, state: {}, contextText: '', ...extra }
}
const button = (name: string): AppElement => control('button', name)
const link = (name: string): AppElement => control('link', name)
const passwordField = control('textbox', 'Password', { tag: 'input', inputType: 'password' })

function view(elements: AppElement[], extra: Partial<AppView> = {}): AppView {
  const hasPasswordField = elements.some((el) => el.inputType === 'password')
  return { url: 'https://www.app.test/', title: 'App', text: elements.map((el) => el.name).join(' '), elements, frameUrls: [], hasPasswordField, ...extra }
}

const VISITOR = view([link('For you'), link('Explore'), button('Log in'), button('Sign up')])
const HOME = [link('For you'), link('Messages'), link('Profile'), link('Settings'), button('Upload')]

describe('signInOffers', () => {
  it.each(['Log in', 'LOG IN', 'Login', 'Sign in', 'Signin', ' Log  in ', 'Log in to App', 'Log in with phone', 'Sign in or sign up', 'Log into App'])('takes "%s" for a way to sign in', (name) => {
    expect(signInOffers(view([button(name)]))).toHaveLength(1)
  })

  it.each(['Login activity', 'Log in history', 'Sign up', 'Log out', 'Where you log in', 'Signing in on a new phone'])('does not take "%s" for one', (name) => {
    expect(signInOffers(view([link(name)]))).toEqual([])
  })

  it('reads buttons and links only, and gives each name once, in lower case', () => {
    const page = view([button('Log in'), link('Log in'), control('heading', 'Sign in'), control('button', 'Sign in', { tag: 'input', inputType: 'submit' })])
    expect(signInOffers(page)).toEqual(['log in', 'sign in'])
  })
})

describe('showsSignInForm', () => {
  it('is a password field with a sign-in control', () => {
    expect(showsSignInForm(view([passwordField, button('Log in')]))).toBe(true)
  })

  it("is a password field on the app's log-in address, whatever its button is called", () => {
    expect(showsSignInForm(view([passwordField, button('Continue')], { url: 'https://www.app.test/accounts/login/?next=x' }))).toBe(true)
  })

  it('is not a page to change the password, even with a link to the login activity', () => {
    const page = view([passwordField, button('Change password'), link('Login activity')], { url: 'https://www.app.test/settings/password' })
    expect(showsSignInForm(page)).toBe(false)
  })

  it('is not a page without a password field', () => {
    expect(showsSignInForm(VISITOR)).toBe(false)
  })
})

describe('looksSignedIn', () => {
  it('is connected when visitors are asked to log in and the account is not', () => {
    expect(looksSignedIn(VISITOR, view(HOME))).toEqual({ state: 'connected', note: null })
  })

  it('is connected when visitors get a form whose buttons say something else', () => {
    expect(looksSignedIn(view([passwordField, button('Log masuk')]), view(HOME)).state).toBe('connected')
  })

  it.each([
    ['a link to the login activity', [...HOME, link('Login activity')]],
    ['a way to log in to another account', [...HOME, button('Log in to another account')]],
    ['a cookie banner', [...HOME, control('dialog', 'Cookies', { tag: 'div' }), button('Allow all cookies'), button('Decline')]],
  ])("is still connected when the account's page has %s", (_what, elements) => {
    expect(looksSignedIn(VISITOR, view(elements)).state).toBe('connected')
  })

  it("is still connected when a pop-up is all that can be used of the account's page", () => {
    const popUp = view([control('dialog', 'Turn on notifications', { tag: 'div' }), button('Turn on'), button('Not now')])
    expect(looksSignedIn(VISITOR, popUp).state).toBe('connected')
  })

  it.each([
    ['has a password field', [passwordField, button('Next')]],
    ['shows the same "Log in" as a visitor\'s', [link('For you'), link('Explore'), button('Log in')]],
    ['only offers to go on as a remembered account', [button('Continue as teen15'), link('Switch accounts'), link('Sign up')]],
  ])("is signed out when the account's page %s", (_what, elements) => {
    expect(looksSignedIn(VISITOR, view(elements))).toEqual({ state: 'signed_out', note: 'The app asks this account to log in.' })
  })

  it("shows a sign-in form as signed out, even with a bot check's frame on it", () => {
    const form = view([passwordField, button('Log in')], { frameUrls: ['https://www.google.com/recaptcha/api2/anchor'] })
    expect(looksSignedIn(VISITOR, form).state).toBe('signed_out')
  })

  it.each([
    ['is a bot check', view([], { title: 'Just a moment...', text: 'Checking your browser.' }), 'The page is a bot check or an access block.'],
    [
      'asks for a code',
      view([control('textbox', 'Code', { tag: 'input' }), button('Verify')], { text: 'Enter the 6-digit verification code' }),
      'The page asks for a 2-factor or login code.',
    ],
    ['is empty', view([], { text: '  ' }), "The app's page was empty."],
    ['shows next to nothing', view([button('Reload page')], { text: 'Something went wrong. Reload page' }), "The app's page showed too little to tell."],
    ['is still on the log-in address', view(HOME, { url: 'https://www.app.test/login' }), 'The app stayed on its log-in address, so SafetyAudit can\'t tell.'],
  ])("can't tell when the account's page %s, and says why", (_what, account, note) => {
    expect(looksSignedIn(VISITOR, account)).toEqual({ state: 'unsure', note })
  })

  it("can't tell when visitors aren't asked to log in either", () => {
    expect(looksSignedIn(view([link('For you'), link('Explore'), link('About')]), view(HOME))).toEqual({
      state: 'unsure',
      note: "This app shows visitors no log-in, so SafetyAudit can't tell.",
    })
  })
})

describe('recordConnection', () => {
  const GOOD = '2026-12-01T08:00:00.000Z'
  const TRIED = '2026-12-02T09:00:00.000Z'
  const NOW = '2026-12-03T10:00:00.000Z'

  /** An account last seen signed in on 1 December, whose password was typed on the 2nd. */
  async function storedAccount() {
    const repo = createMemoryAppRepository()
    const { id } = await repo.addTestAccount({
      id: 'acc-1', projectId: 'p-1', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.login@example.test', handles: [], passwordCiphertext: 'sealed', untouched: false, createdBy: null,
    })
    await repo.updateTestAccount(id, { connection: 'connected', connectionNote: 'An earlier note.', connectionCheckedAt: GOOD, passwordTriedAt: TRIED })
    return { repo, id }
  }

  it('writes down when the account was seen signed in, and leaves the day of the password alone', async () => {
    const { repo, id } = await storedAccount()
    const returned = await recordConnection(repo, id, { connection: 'connected', note: null, at: NOW })
    const stored = await repo.getTestAccount(id)
    expect(stored).toMatchObject({ connection: 'connected', connectionNote: null, connectionCheckedAt: NOW, passwordTriedAt: TRIED })
    expect(returned).toEqual(stored)
  })

  it.each(['needs_reconnect', 'not_connected'] as const)('keeps the last good time when the account becomes %s', async (connection) => {
    const { repo, id } = await storedAccount()
    await recordConnection(repo, id, { connection, note: 'The app asks this account to log in.', at: NOW })
    expect(await repo.getTestAccount(id)).toMatchObject({ connection, connectionNote: 'The app asks this account to log in.', connectionCheckedAt: GOOD, passwordTriedAt: TRIED })
  })
})
