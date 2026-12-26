import { describe, expect, it } from 'vitest'
import { isAccountInUse, looksSignedIn, recordConnection, showsSignInForm, signInAnswer, signInOffers } from '../../../../src/features/evidence/appConnection.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { button, control, link, passwordField, view } from '../../../fixtures/appViews.js'

/** Whether an account is signed in is read from two pages: the app's start page as a visitor sees it, and as the account does. */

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

describe('signInAnswer', () => {
  const STILL_ASKS = 'The app still asks this account to log in after its login name and password were typed.'
  const codePage = view([control('textbox', 'Code', { tag: 'input' }), button('Verify')], { text: 'Enter the 6-digit verification code' })

  it('is signed in on a page that no longer asks to log in', () => {
    expect(signInAnswer(view(HOME), false)).toEqual({ state: 'signed_in', why: null })
  })

  it.each([
    ['with a way to log in to another account', view([...HOME, button('Log in to another account')])],
    ['that says a log-in needs too many attempts elsewhere', view(HOME, { text: 'Too many attempts? Try again later.' })],
    ["on the app's daily limit, which only an account can reach", view([], { text: "You've reached your daily limit. Come back tomorrow." })],
  ])('is also signed in on a page %s', (_what, page) => {
    expect(signInAnswer(page, false).state).toBe('signed_in')
  })

  it.each([
    ['the log-in form', view([passwordField, button('Log in')]), false],
    ['a password field on the address it was typed on, whatever its button is called', view([passwordField, button('Continue')]), true],
    ['nothing but a way to log in', view([link('Explore'), button('Log in')]), false],
  ])('still asks when the page shows %s', (_what, page, onLogInPath) => {
    expect(signInAnswer(page, onLogInPath)).toEqual({ state: 'still_asks', why: STILL_ASKS })
  })

  it.each([
    ['a code', codePage, 'The page asks for a 2-factor or login code.'],
    ['a captcha, also on the log-in form', view([passwordField, button('Log in')], { frameUrls: ['https://www.google.com/recaptcha/api2/anchor'] }), 'The page asks for a captcha.'],
  ])('is a check a person can clear when the page asks for %s', (_what, page, why) => {
    expect(signInAnswer(page, true)).toEqual({ state: 'check', why })
  })

  it.each([
    ['too many attempts, on the form', view([passwordField, button('Log in')], { text: 'Maximum number of attempts reached. Try again later.' }), false, 'The app says there were too many sign-in attempts.'],
    ['too many attempts, on the log-in address', view([button('Back')], { text: 'Too many attempts. Please wait a while.' }), true, 'The app says there were too many sign-in attempts.'],
    ['a locked account', view([], { text: 'Account locked. We have locked your account.' }), false, 'The page reports suspicious activity or a locked account.'],
  ])('is refused when the page says %s', (_what, page, onLogInPath, why) => {
    expect(signInAnswer(page, onLogInPath)).toEqual({ state: 'refused', why })
  })

  it('tells nothing from an empty page', () => {
    expect(signInAnswer(view([], { text: ' ' }), true)).toEqual({ state: 'unclear', why: null })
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

describe('isAccountInUse', () => {
  const run = { id: 'run-1', capturedInRunId: 'run-1', source: 'app', status: 'capturing' } as EvidenceRun

  it.each(['not_connected', 'connected'] as const)('%s: in use while a check runs in the app', (connection) => {
    expect(isAccountInUse({ connection }, [run])).toBe(true)
    expect(isAccountInUse({ connection }, [])).toBe(false)
  })

  it.each([
    ['a check of public pages', { source: 'pages' }],
    ['a check of the code', { source: 'repo' }],
    ['saved steps judged again', { capturedInRunId: 'run-0' }],
  ] as const)('not by %s', (_what, over) => {
    expect(isAccountInUse({ connection: 'connected' }, [{ ...run, ...over }])).toBe(false)
  })

  it('one that needs reconnecting never is: a run has stopped using it', () => {
    expect(isAccountInUse({ connection: 'needs_reconnect' }, [run])).toBe(false)
  })
})
