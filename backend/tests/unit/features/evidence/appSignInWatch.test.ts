import { describe, expect, it } from 'vitest'
import type { PasswordGate } from '../../../../src/features/evidence/appConnection.js'
import { asClause, createSignInWatch, credentialRefusal, type SignInWatch } from '../../../../src/features/evidence/appSignInWatch.js'
import type { AgentAccount, AppView } from '../../../../src/features/evidence/appTypes.js'
import { button, control, link, passwordField, view } from '../../../fixtures/appViews.js'

/** What the check loop does with the app's answer to a sign-in, page by page. The browser tests are in appCheck.passwordGate.test.ts. */

const TEEN = { id: 'acc-teen', label: 'Teen 15' } as AgentAccount
const HOME = view([link('For you'), link('Messages'), link('Settings')])
const FORM = view([passwordField, button('Log in')], { url: 'https://www.app.test/login' })
const VISITOR = view([link('Explore'), button('Log in'), button('Sign up')])
const CODE_PAGE = view([control('textbox', 'Code', { tag: 'input' }), button('Verify')], { text: 'Enter the 6-digit verification code' })
const BLANK = view([], { text: '' })
const STILL_ASKS = 'The app still asks this account to log in after its login name and password were typed.'
const CODE = 'The page asks for a 2-factor or login code.'

interface World {
  watch: SignInWatch
  /** Everything the pool and the gate were told, in order. */
  told: string[]
  /** The fields the gate was asked about. */
  asked: () => string[]
  controller: AbortController
}

interface WorldOptions {
  gated?: boolean
  kept?: boolean
  waitMs?: number
  /** What each next read of the page gives. */
  pages?: (AppView | null)[]
  onLogInPath?: boolean
  mayType?: string | null
  /** Whether the account was seen signed in before. */
  isSignedIn?: boolean
}

function watching(opts: WorldOptions = {}): World {
  const told: string[] = []
  let asked: string[] = []
  const controller = new AbortController()
  const pages = [...(opts.pages ?? [])]
  const gate: PasswordGate = {
    mayType: async (_id, field) => {
      asked = [...asked, field]
      return opts.mayType ?? null
    },
    passwordTyped: () => void told.push('gate: password typed'),
    sent: () => void told.push('gate: sent'),
    signedIn: async (_id, kept) => void told.push(`gate: signed in, ${kept ? 'kept' : 'not kept'}`),
    refused: async (_id, why) => void told.push(`gate: refused: ${why}`),
  }
  const watch = createSignInWatch({
    pool: {
      isSignedIn: () => opts.isSignedIn ?? false,
      noteSignedIn: (_id, signedIn) => void told.push(`pool: signed in ${signedIn}`),
      markUnusable: (_id, reason) => {
        told.push(`pool: unusable: ${reason}`)
        return { loginFailures: 0, unusable: reason }
      },
      saveSignIns: async () => new Set(opts.kept === false ? [] : [TEEN.id]),
    },
    ...(opts.gated === false ? {} : { gate }),
    onLogInPath: () => opts.onLogInPath ?? false,
    read: async () => pages.shift() ?? null,
    waitMs: opts.waitMs,
    pollMs: 1,
    signal: controller.signal,
  })
  return { watch, told, asked: () => asked, controller }
}

describe('the first page of a session', () => {
  const ASKS_FOR_PASSWORD = view([passwordField, button('Continue')])
  const NAME_FIRST = view([control('textbox', 'Phone or email', { tag: 'input' }), button('Next')], { url: 'https://www.app.test/login' })

  it.each([
    ['signed in when it asks nobody to log in', HOME, true, ['pool: signed in true']],
    ['signed out when it shows the form', FORM, false, ['pool: signed in false']],
    ['signed out when it offers a log-in, as visitors get', VISITOR, false, ['pool: signed in false']],
    ['signed out when it asks for a password without a word about logging in', ASKS_FOR_PASSWORD, false, ['pool: signed in false']],
    ['signed out when it is the log-in that asks for the name first', NAME_FIRST, false, ['pool: signed in false']],
    ['unknown when it is a bot check or asks for a code', CODE_PAGE, false, []],
    ['unknown when it is empty', BLANK, false, []],
    ['unknown when it only offers another account', view([link('For you'), button('Log in to another account')]), false, []],
  ])('is %s', (_what, page, looksIn, told) => {
    const w = watching()
    expect(w.watch.opened(TEEN, page)).toBe(looksIn)
    expect(w.told).toEqual(told)
  })

  it('is no log-in when it asks an account seen signed in for its password', () => {
    const w = watching({ isSignedIn: true })
    expect(w.watch.opened(TEEN, ASKS_FOR_PASSWORD)).toBe(true)
    expect(w.told).toEqual(['pool: signed in true'])
  })
})

describe('an account the app asks to log in, and SafetyAudit could not', () => {
  it('is set aside and needs a person', async () => {
    const w = watching({ isSignedIn: true })
    await w.watch.needsPerson(TEEN, 'The app asks this account to log in.')
    expect(w.told).toEqual(['pool: signed in false', 'pool: unusable: the app asks this account to log in', 'gate: refused: The app asks this account to log in.'])
  })
})

describe('the answer to a form that was sent', () => {
  it('is passed on once: signed in, saved, and whether it was kept', async () => {
    const w = watching()
    w.watch.sent(TEEN)
    expect(await w.watch.settle(TEEN, HOME, false)).toBe('signed_in')
    expect(await w.watch.settle(TEEN, HOME, false)).toBeNull()
    expect(w.told).toEqual(['gate: sent', 'pool: signed in true', 'gate: signed in, kept'])
  })

  it('says so when the sign-in could not be kept', async () => {
    const w = watching({ kept: false })
    w.watch.sent(TEEN)
    await w.watch.settle(TEEN, HOME, false)
    expect(w.told.at(-1)).toBe('gate: signed in, not kept')
  })

  it('sets a refused account aside, and says why', async () => {
    const w = watching()
    w.watch.sent(TEEN)
    expect(await w.watch.settle(TEEN, FORM, false)).toBe('refused')
    expect(w.told).toEqual([
      'gate: sent',
      'pool: signed in false',
      'pool: unusable: the app still asks this account to log in after its login name and password were typed',
      `gate: refused: ${STILL_ASKS}`,
    ])
  })

  it('leaves the account in use without a gate, as the count of failed sign-ins decides then', async () => {
    const w = watching({ gated: false })
    w.watch.sent(TEEN)
    expect(await w.watch.settle(TEEN, FORM, false)).toBe('refused')
    expect(w.told).toEqual(['pool: signed in false'])
  })

  it('waits for a page a person can clear, which counts as refused once its time is up', async () => {
    const w = watching()
    w.watch.sent(TEEN)
    expect(await w.watch.settle(TEEN, CODE_PAGE, false)).toBeNull()
    expect(await w.watch.settle(TEEN, CODE_PAGE, true)).toBe('refused')
    expect(w.told.at(-1)).toBe(`gate: refused: ${CODE}`)
  })

  it('waits for an empty page, however often it is read', async () => {
    const w = watching()
    w.watch.sent(TEEN)
    expect(await w.watch.settle(TEEN, BLANK, true)).toBeNull()
    expect(await w.watch.settle(TEEN, HOME, true)).toBe('signed_in')
  })

  it('is nothing when no form was sent, whatever the page shows', async () => {
    const w = watching()
    expect(await w.watch.settle(TEEN, FORM, true)).toBeNull()
    expect(w.told).toEqual([])
  })
})

describe('waiting for the answer', () => {
  it('reads the page again while it still asks, is empty or cannot be read', async () => {
    const w = watching({ waitMs: 5_000, pages: [FORM, null, BLANK, HOME, FORM] })
    expect(await w.watch.answered(TEEN, FORM)).toBe(HOME)
  })

  it.each([
    ['a page behind the form', HOME],
    ['a page a person can clear', CODE_PAGE],
    ['a refusal in words', view([passwordField, button('Log in')], { text: 'Too many attempts. Try again later.' })],
  ])('does not wait on %s', async (_what, page) => {
    const w = watching({ waitMs: 5_000, pages: [FORM] })
    expect(await w.watch.answered(TEEN, page)).toBe(page)
  })

  it('gives up when the time is over, with the page as it is then', async () => {
    const last = view([passwordField, button('Log in')], { text: 'Wrong password' })
    expect(await watching({ waitMs: 0, pages: [last] }).watch.answered(TEEN, FORM)).toBe(FORM)
    const w = watching({ waitMs: 40, pages: Array.from({ length: 500 }, () => last) })
    expect(await w.watch.answered(TEEN, FORM)).toBe(last)
  })

  it('ends as soon as the run is stopped', async () => {
    const w = watching({ waitMs: 60_000, pages: Array.from({ length: 5 }, () => FORM) })
    w.controller.abort()
    expect(await w.watch.answered(TEEN, FORM)).toBe(FORM)
  })
})

describe('whether anything may be typed', () => {
  it('is the reason of the refused step, and sets the account aside', async () => {
    const w = watching({ mayType: 'This account needs reconnecting.' })
    expect(await w.watch.mayType(TEEN, 'password')).toBe("Teen 15 can't be used in this run: this account needs reconnecting")
    expect(w.told).toEqual(['pool: unusable: this account needs reconnecting'])
  })

  it('is yes with a try left, and always without a gate', async () => {
    expect(await watching().watch.mayType(TEEN, 'password')).toBeNull()
    expect(await watching({ gated: false }).watch.mayType(TEEN, 'password')).toBeNull()
  })

  it('depends on the field, and the gate is told once the password is in it', async () => {
    const w = watching()
    await w.watch.mayType(TEEN, 'login')
    await w.watch.mayType(TEEN, 'password')
    w.watch.passwordTyped(TEEN)
    expect(w.asked()).toEqual(['login', 'password'])
    expect(w.told).toEqual(['gate: password typed'])
  })
})

describe('credentialRefusal', () => {
  const WHY = 'the app asked for a code'
  const REFUSED = `Teen 15 can't be used in this run: ${WHY}`
  const click = (page: AppView, name: string) => {
    const el = page.elements.find((e) => e.name === name) ?? null
    return credentialRefusal({ type: 'click', ref: el?.ref ?? '' }, el, page, TEEN, { unusable: WHY, isSignedIn: false })
  }

  it("refuses every way to send an unusable account's form", () => {
    const form = view([passwordField, button('Continue'), button('Log in'), control('button', 'Entrar', { tag: 'button', inputType: 'submit' })])
    expect(click(form, 'Continue')).toBe(REFUSED)
    expect(click(form, 'Log in')).toBe(REFUSED)
    expect(click(form, 'Entrar')).toBe(REFUSED)
  })

  it('leaves a "Continue" on any other page alone', () => {
    expect(click(view([button('Continue')]), 'Continue')).toBeNull()
  })

  describe('a password field on a page of the app', () => {
    const fillInto = (page: AppView, isSignedIn: boolean) =>
      credentialRefusal({ type: 'fill_credential', ref: passwordField.ref, account: TEEN.label, field: 'password' }, passwordField, page, TEEN, { unusable: null, isSignedIn })
    const CHANGE_PASSWORD = view([passwordField, button('Change password')], { url: 'https://www.app.test/settings/password' })

    it('gets nothing for an account that is signed in, as the page is no log-in', () => {
      expect(fillInto(CHANGE_PASSWORD, true)).toBe("Teen 15 is signed in and this page is no log-in, so its login name and password aren't typed here.")
    })

    it('is a log-in while the account is signed out, or once the page shows the sign-in form', () => {
      expect(fillInto(CHANGE_PASSWORD, false)).toBeNull()
      expect(fillInto(FORM, true)).toBeNull()
    })
  })
})

describe('asClause', () => {
  it('makes a sentence the end of another one, and leaves names as they are', () => {
    expect(asClause('The app asks for a code.')).toBe('the app asks for a code')
    expect(asClause('This account was removed.')).toBe('this account was removed')
    expect(asClause('Another check is signing this account in right now.')).toBe('Another check is signing this account in right now')
  })
})
