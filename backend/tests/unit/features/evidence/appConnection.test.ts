import { describe, expect, it, vi } from 'vitest'
import {
  isAccountInUse,
  isVisitorsPage,
  judgeOwnPage,
  looksSignedIn,
  recordConnection,
  showsSignInForm,
  signInAnswer,
  signInOffers,
  wayToSignIn,
} from '../../../../src/features/evidence/appConnection.js'
import type { AppView } from '../../../../src/features/evidence/appTypes.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { button, control, link, passwordField, view } from '../../../fixtures/appViews.js'

/** Whether an account is signed in is read from two pages: the app's start page as a visitor sees it, and as the account does. */

const VISITOR = view([link('For you'), link('Explore'), button('Log in'), button('Sign up')])
const HOME = [link('For you'), link('Messages'), link('Profile'), link('Settings'), button('Upload')]
const LOG_IN_ADDRESS = 'https://www.app.test/login'
/** A log-in that asks for the name first, and for the password on the next page. */
const NAME_FIRST = view([control('textbox', 'Phone or email', { tag: 'input' }), button('Next')], { url: LOG_IN_ADDRESS })
const CONNECTED = { state: 'connected', note: null }
const SIGNED_OUT = { state: 'signed_out', note: 'The app asks this account to log in.' }
const ON_LOG_IN_ADDRESS = { state: 'unsure', note: "The app stayed on its log-in address, so SafetyAudit can't tell." }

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

  it('is signed out when the account is sent to the same log-in as visitors, which asks for the name first', () => {
    expect(looksSignedIn(NAME_FIRST, NAME_FIRST)).toEqual(SIGNED_OUT)
  })

  it('is connected when only visitors are sent to a log-in that asks for the name first', () => {
    expect(looksSignedIn(NAME_FIRST, view(HOME))).toEqual(CONNECTED)
  })

  it("can't tell when visitors aren't asked to log in either", () => {
    expect(looksSignedIn(view([link('For you'), link('Explore'), link('About')]), view(HOME))).toEqual({
      state: 'unsure',
      note: "This app shows visitors no log-in, so SafetyAudit can't tell.",
    })
  })
})

describe("judgeOwnPage: an account's own page, compared with a visitor's only when that is needed", () => {
  async function judge(account: AppView, visitors: AppView | null = VISITOR) {
    const visitor = vi.fn(async () => visitors)
    return { ...(await judgeOwnPage(account, visitor)), compared: visitor.mock.calls.length > 0 }
  }

  it.each([
    ['no offer to log in', view(HOME), CONNECTED],
    ['the log-in form', view([passwordField, button('Log in')]), SIGNED_OUT],
    ['only an offer to go on as a remembered account', view([button('Continue as teen15'), link('Switch accounts'), link('Sign up')]), SIGNED_OUT],
    ['nothing', view([], { text: '' }), { state: 'unsure', note: "The app's page was empty." }],
    ['next to nothing', view([button('Reload page')]), { state: 'unsure', note: "The app's page showed too little to tell." }],
    ['a bot check', view([], { title: 'Just a moment...', text: 'Checking your browser.' }), { state: 'unsure', note: 'The page is a bot check or an access block.' }],
  ])('needs no comparison for a page with %s', async (_what, account, expected) => {
    expect(await judge(account)).toEqual({ ...expected, compared: false })
  })

  it.each([
    ['the "Log in" that visitors get', view([...HOME, button('Log in')]), VISITOR, SIGNED_OUT],
    ["a log-in that visitors don't get", view([...HOME, button('Log in to another account')]), VISITOR, CONNECTED],
    ['that log-in, where visitors are asked for their name first', view([...HOME, button('Log in to another account')]), NAME_FIRST, CONNECTED],
    ['the log-in address that visitors are sent to', NAME_FIRST, NAME_FIRST, SIGNED_OUT],
    ["the app's log-in address without its form", view(HOME, { url: LOG_IN_ADDRESS }), VISITOR, ON_LOG_IN_ADDRESS],
  ])('compares a page with %s', async (_what, account, visitors, expected) => {
    expect(await judge(account, visitors)).toEqual({ ...expected, compared: true })
  })

  it.each([
    ['a plain "Log in" is for visitors', view([...HOME, button('Log in')]), SIGNED_OUT],
    ['a log-in to another account is for someone signed in', view([...HOME, button('Log in to another account')]), CONNECTED],
    ["the log-in address alone doesn't tell", view(HOME, { url: LOG_IN_ADDRESS }), ON_LOG_IN_ADDRESS],
  ])("goes by the page itself when the visitor's says nothing: %s", async (_what, account, expected) => {
    expect(await judge(account, null)).toMatchObject(expected)
    expect(await judge(account, view([link('For you'), link('Explore'), link('About')]))).toMatchObject(expected)
  })
})

describe('isVisitorsPage', () => {
  it.each([
    ['the log-in form', view([passwordField, button('Log in')]), VISITOR, true],
    ["the app's log-in address", NAME_FIRST, VISITOR, true],
    ['an offer that visitors get too', view([...HOME, button('Log in')]), VISITOR, true],
    ["an offer that visitors don't get", view([...HOME, button('Log in to another account')]), VISITOR, false],
    ['no offer', view(HOME), VISITOR, false],
    ['a plain "Log in", with nothing to compare', view([...HOME, button('Log in')]), null, true],
    ['a log-in to another account, with nothing to compare', view([...HOME, button('Log in to another account')]), null, false],
    ['a page that asks for the password again', view([passwordField, button('Continue')], { url: 'https://www.app.test/settings/email' }), VISITOR, false],
  ])('answers for a page with %s', async (_what, page, visitors, answer) => {
    expect(await isVisitorsPage(page, async () => visitors)).toBe(answer)
  })
})

describe("wayToSignIn: the next step to the app's log-in form", () => {
  const next = (names: string[], tried: string[] = []): string | null => wayToSignIn(view(names.map(link)), new Set(tried))?.name ?? null

  it.each([
    ['a plain "Log in" before all else', ['Log in with email', 'Explore', 'Log in'], 'Log in'],
    ['the log-in by login name, not by another service', ['Log in with OtherService', 'Log in with email or username'], 'Log in with email or username'],
    ['a way by login name that has no word of logging in', ['Continue with OtherService', 'Use QR code', 'Use phone / email / username'], 'Use phone / email / username'],
    ['a log-in in other words', ['Explore', 'Log in or sign up'], 'Log in or sign up'],
  ])('takes %s', (_what, names, name) => {
    expect(next(names)).toBe(name)
  })

  it.each(['Sign up with email', 'Create a username', 'Forgot password?', 'Reset your password', 'Change email', 'Log in with OtherService', 'Login activity', 'Explore'])('never takes "%s"', (name) => {
    expect(next([name])).toBeNull()
  })

  it('takes no step twice, as a page may keep its "Log in" above the form', () => {
    expect(next(['Log in', 'Use email'], ['log in'])).toBe('Use email')
    expect(next(['Log in'], ['log in'])).toBeNull()
  })

  it('takes only what can be pressed', () => {
    expect(wayToSignIn(view([control('heading', 'Log in', { tag: 'h1' }), control('textbox', 'Email', { tag: 'input' })]), new Set())).toBeNull()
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

  it.each(['check', 'collect', 'audit'] as const)('one that needs reconnecting never is: a run of kind %s has stopped using it', (kind) => {
    expect(isAccountInUse({ connection: 'needs_reconnect' }, [{ ...run, kind }])).toBe(false)
  })

  it.each(['collect', 'audit'] as const)('one that was never connected can be connected during a run of kind %s, which opens connected ones only', (kind) => {
    expect(isAccountInUse({ connection: 'not_connected' }, [{ ...run, kind }])).toBe(false)
    expect(isAccountInUse({ connection: 'connected' }, [{ ...run, kind }])).toBe(true)
    expect(isAccountInUse({ connection: 'not_connected' }, [{ ...run, kind }, { ...run, kind: 'check' }])).toBe(true)
  })

  it('is free while a run waits for another day', () => {
    const now = Date.parse('2026-12-27T08:00:00.000Z')
    const waitsUntil = (ms: number): EvidenceRun => ({ ...run, kind: 'audit', status: 'queued', resumeAfter: new Date(now + ms).toISOString() })
    expect(isAccountInUse({ connection: 'connected' }, [waitsUntil(60_000)], now)).toBe(false)
    expect(isAccountInUse({ connection: 'connected' }, [waitsUntil(-1)], now)).toBe(true)
  })
})
