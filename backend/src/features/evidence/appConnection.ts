/**
 * Whether a test account is signed in, read from two pages: the app's start page as a visitor sees it, and as the account
 * does. No app is known by name: what counts is that visitors are asked to log in and the account is not.
 * Also what the app answers to a login name and password, and how often SafetyAudit may type them.
 */
import { saysSignInLockedOut } from './appFields.js'
import { detectBlock, isClearableBlock, TIME_LIMIT_REASON } from './appSafetyBlock.js'
import { LOGIN_PATH } from './appSafetyWords.js'
import type { AppRepository } from './appRepository.js'
import type { AccountConnection, AppElement, AppView, TestAccount } from './appTypes.js'
import { PASSWORD_TRY_EVERY_MS } from './config.js'
import type { EvidenceRun } from './types.js'

/** `note`: why the account isn't signed in, or why nothing can be told, as a sentence. */
export type SignInCheck = { state: 'connected'; note: null } | { state: 'signed_out' | 'unsure'; note: string }
export type SignInState = SignInCheck['state']

export const CONNECTED: SignInCheck = Object.freeze({ state: 'connected' as const, note: null })
export const SIGNED_OUT: SignInCheck = Object.freeze({ state: 'signed_out' as const, note: 'The app asks this account to log in.' })
const EMPTY_PAGE = "The app's page was empty."
const TOO_LITTLE = "The app's page showed too little to tell."
const NOTHING_TO_COMPARE = "This app shows visitors no log-in, so SafetyAudit can't tell."
const ON_LOG_IN_ADDRESS = "The app stayed on its log-in address, so SafetyAudit can't tell."

/** A way to sign in, by its whole name: "Log in", "Log in with phone", "Log into App". Never "Login activity". */
const SIGN_IN_OFFER = /^(?:log|sign) ?in(?:to\b.*| (?:to|with|or|now|here)\b.*)?$/i
/** What an app offers an account it remembers but has signed out: "Continue as sam". */
const REMEMBERED_ACCOUNT = /^(?:continue|(?:log|sign) ?in) as\b/i
/** A plain "Log in", as visitors get. "Log in to another account" is one a signed-in account sees too. */
const PLAIN_OFFER = /^(?:log|sign) ?in$/i
/** A way in by a login name or a password, as SafetyAudit has them: never one by another service. */
const BY_LOGIN_NAME = /\b(?:e-?mail|user ?name|password)\b/i
const NO_WAY_IN = /\b(?:sign ?up|create|register|new|forgot(?:ten)?|reset|change)\b/i
/** An error page has a button or two; the start page of an app someone is signed in to has more. */
const FEWEST_CONTROLS = 3

export const unsure = (note: string): SignInCheck => ({ state: 'unsure', note })

const nameOf = (el: AppElement): string => el.name.trim().replace(/\s+/g, ' ')
/** A control's name as it is compared: in lower case, with single spaces. */
export const plainNameOf = (el: AppElement): string => nameOf(el).toLowerCase()
const isPressable = (el: AppElement): boolean => el.role === 'button' || el.role === 'link' || el.inputType === 'submit'
const isDialog = (el: AppElement): boolean => el.role === 'dialog' || el.role === 'alertdialog'

function isOnLogInAddress(view: AppView): boolean {
  try {
    return LOGIN_PATH.test(new URL(view.url).pathname)
  } catch {
    return false
  }
}

/** The names of the page's sign-in buttons and links, in lower case, each once. */
export function signInOffers(view: AppView): string[] {
  return [...new Set(view.elements.filter(isPressable).map(plainNameOf).filter((name) => SIGN_IN_OFFER.test(name)))]
}

/** A password field with a way to sign in, or on the app's log-in address. A page to change the password is none. */
export function showsSignInForm(view: AppView): boolean {
  return view.hasPasswordField && (isOnLogInAddress(view) || signInOffers(view).length > 0)
}

/** A page with next to nothing to press, and no pop-up that hides the rest: an error page, or one still drawing. */
function showsTooLittle(view: AppView): boolean {
  return view.elements.length < FEWEST_CONTROLS && !view.elements.some(isDialog)
}

const isEmpty = (view: AppView): boolean => view.elements.length === 0 && view.text.trim() === ''
const asksVisitors = (visitor: AppView): boolean => visitor.hasPasswordField || isOnLogInAddress(visitor) || signInOffers(visitor).length > 0
const connectedUnlessBare = (account: AppView): SignInCheck => (showsTooLittle(account) ? unsure(TOO_LITTLE) : CONNECTED)

/** The app's log-in: its form, or any page on its log-in address, such as one that asks for the name first. */
export const isLogInPage = (view: AppView): boolean => showsSignInForm(view) || isOnLogInAddress(view)

/** The app's log-in, or a page with a plain "Log in": its links are a visitor's, and say nothing about the account's own settings. */
export const looksLikeVisitorsPage = (view: AppView): boolean => isLogInPage(view) || signInOffers(view).some((offer) => PLAIN_OFFER.test(offer))

/** What an account's page says without a visitor's beside it, or null. */
function saysByItself(account: AppView): SignInCheck | null {
  if (showsSignInForm(account)) return SIGNED_OUT
  const block = detectBlock(account)
  if (block !== null) return unsure(block)
  if (account.hasPasswordField || account.elements.some((el) => isPressable(el) && REMEMBERED_ACCOUNT.test(nameOf(el)))) return SIGNED_OUT
  return isEmpty(account) ? unsure(EMPTY_PAGE) : null
}

/** Compares the app's start page as a visitor sees it with the account's own. */
export function looksSignedIn(visitor: AppView, account: AppView): SignInCheck {
  const byItself = saysByItself(account)
  if (byItself !== null) return byItself
  if (!asksVisitors(visitor)) return unsure(NOTHING_TO_COMPARE)
  const visitorOffers = signInOffers(visitor)
  if (signInOffers(account).some((offer) => visitorOffers.includes(offer))) return SIGNED_OUT
  if (!isOnLogInAddress(account)) return connectedUnlessBare(account)
  // A log-in that asks for the name first has no password field and no "Log in" yet: that visitors are sent there too tells.
  const asksNameFirst = isOnLogInAddress(visitor) && !visitor.hasPasswordField && visitorOffers.length === 0
  return asksNameFirst ? SIGNED_OUT : unsure(ON_LOG_IN_ADDRESS)
}

/**
 * Whether an account is signed in, from its own page. The visitor's page is asked for only when this one offers a log-in or is on the
 * log-in address. Where it gives nothing to compare (null, or no log-in), a plain "Log in" counts as one for visitors.
 */
export async function judgeOwnPage(account: AppView, visitor: () => Promise<AppView | null>): Promise<SignInCheck> {
  const byItself = saysByItself(account)
  if (byItself !== null) return byItself
  const offers = signInOffers(account)
  if (offers.length === 0 && !isOnLogInAddress(account)) return connectedUnlessBare(account)
  const seen = await visitor()
  if (seen !== null && asksVisitors(seen)) return looksSignedIn(seen, account)
  if (offers.some((offer) => PLAIN_OFFER.test(offer))) return SIGNED_OUT
  return isOnLogInAddress(account) ? unsure(ON_LOG_IN_ADDRESS) : connectedUnlessBare(account)
}

/** Whether a page met on the way is one visitors get: the app's log-in, or one that offers to log in as their start page does. */
export async function isVisitorsPage(view: AppView, visitor: () => Promise<AppView | null>): Promise<boolean> {
  if (isLogInPage(view)) return true
  const offers = signInOffers(view)
  if (offers.length === 0) return false
  const seen = await visitor()
  if (seen === null || !asksVisitors(seen)) return offers.some((offer) => PLAIN_OFFER.test(offer))
  const visitorOffers = signInOffers(seen)
  return offers.some((offer) => visitorOffers.includes(offer))
}

/**
 * The button or link to press next on the way to the app's log-in form, or null. `tried`: the names pressed before (plainNameOf), as a
 * page may keep its "Log in" above a list of ways to log in.
 */
export function wayToSignIn(view: AppView, tried: ReadonlySet<string>): AppElement | null {
  const ways = view.elements.filter((el) => isPressable(el) && !tried.has(plainNameOf(el)))
  const first = (fits: (name: string) => boolean): AppElement | undefined => ways.find((el) => fits(plainNameOf(el)))
  return (
    first((name) => PLAIN_OFFER.test(name)) ??
    first((name) => SIGN_IN_OFFER.test(name) && BY_LOGIN_NAME.test(name)) ??
    first((name) => BY_LOGIN_NAME.test(name) && !NO_WAY_IN.test(name)) ??
    first((name) => SIGN_IN_OFFER.test(name) && !/\bwith\b/.test(name)) ??
    null
  )
}

/** What the app's page says after an account's login name and password were sent. */
export interface SignInAnswer {
  /** 'still_asks': it may only be slow. 'check': a page a person can clear, such as one that asks for a code. 'unclear': an empty page. */
  state: 'signed_in' | 'still_asks' | 'check' | 'refused' | 'unclear'
  /** A sentence, unless the account is signed in or nothing can be told yet. */
  why: string | null
}

const STILL_ASKS = 'The app still asks this account to log in after its login name and password were typed.'
const TOO_MANY_TRIES = 'The app says there were too many sign-in attempts.'

/** `onLogInPath`: the page is on the address the password was typed on. */
export function signInAnswer(view: AppView, onLogInPath: boolean): SignInAnswer {
  if (saysSignInLockedOut(view, onLogInPath)) return { state: 'refused', why: TOO_MANY_TRIES }
  const block = detectBlock(view)
  // Only an account that is signed in can use up its daily limit.
  if (block === TIME_LIMIT_REASON) return { state: 'signed_in', why: null }
  if (block !== null) return { state: isClearableBlock(block) ? 'check' : 'refused', why: block }
  const asks = showsSignInForm(view) || (onLogInPath && view.hasPasswordField) || signInOffers(view).some((offer) => PLAIN_OFFER.test(offer))
  if (asks) return { state: 'still_asks', why: STILL_ASKS }
  return { state: isEmpty(view) ? 'unclear' : 'signed_in', why: null }
}

/** Writes down whether the account is signed in. The last good time stays when it isn't, and so does the day its password was typed. */
export async function recordConnection(
  appRepo: Pick<AppRepository, 'updateTestAccount'>,
  accountId: string,
  { connection, note, at }: { connection: AccountConnection; note: string | null; at: string },
): Promise<TestAccount> {
  return appRepo.updateTestAccount(accountId, { connection, connectionNote: note, ...(connection === 'connected' ? { connectionCheckedAt: at } : {}) })
}

/** Whether the run signs test accounts in. Judging saved steps again doesn't, nor do checks of public pages or code. */
export const usesAccounts = (run: EvidenceRun): boolean => run.source === 'app' && run.capturedInRunId === run.id

/**
 * Whether the account can't be signed in or checked now. `active`: the runs still going where it is used. A run has stopped
 * using an account that needs reconnecting, so that one can be reconnected at any time. Saving the screens and auditing a whole
 * checklist open connected accounts only, so any other one can be connected meanwhile; and a run that waits for another day uses none.
 */
export function isAccountInUse(account: Pick<TestAccount, 'connection'>, active: readonly EvidenceRun[], now: number = Date.now()): boolean {
  if (account.connection === 'needs_reconnect') return false
  const waits = (run: EvidenceRun): boolean => run.resumeAfter !== null && Date.parse(run.resumeAfter) > now
  const opensConnectedOnly = (run: EvidenceRun): boolean => run.kind === 'collect' || run.kind === 'audit'
  return active.some((run) => usesAccounts(run) && !waits(run) && (account.connection === 'connected' || !opensConnectedOnly(run)))
}

// Read by both roles: a check that fails keeps the sentence.
export const ALL_NEED_RECONNECTING = 'Every test account needs reconnecting. The head auditor can reconnect one, and an auditor can then start the check again.'
export const ALL_NEED_RECONNECTING_ELSEWHERE = 'Every test account needs reconnecting. The head auditor can reconnect one in the project they belong to, and an auditor can then start the check again.'
const NEEDS_RECONNECTING = 'This account needs reconnecting.'
const TYPED_TODAY = 'The app asks this account to log in again, and SafetyAudit types a password at most once a day.'
const TYPED_ELSEWHERE = 'Another check is signing this account in right now.'
const ACCOUNT_REMOVED = 'This account was removed.'
const TRY_NOT_RECORDED = "The day's try at the password couldn't be written down, so nothing was typed."

/** Why the account's password may not be typed now, as a sentence, or null. */
export function mayTypePassword(account: Pick<TestAccount, 'connection' | 'passwordTriedAt'>, now: number): string | null {
  if (account.connection === 'needs_reconnect') return NEEDS_RECONNECTING
  const isToday = account.passwordTriedAt !== null && now - Date.parse(account.passwordTriedAt) < PASSWORD_TRY_EVERY_MS
  return isToday ? TYPED_TODAY : null
}

/** Lets each account's password be typed at most once a day, whatever the app answers, and writes down what came of it. Never throws. */
export interface PasswordGate {
  /**
   * Null: go ahead, and the day's try is written down. A login name and its password are one try: the password may go into its
   * field once, the login name until the form is sent. Otherwise why not, as a sentence.
   */
  mayType(accountId: string, field: 'login' | 'password'): Promise<string | null>
  /** The password is in its field: a button of any name may send it from now on. */
  passwordTyped(accountId: string): void
  /** The form was sent: whatever is typed after it would be another try. */
  sent(accountId: string): void
  /** The app let the account in. `kept`: its sign-in is stored for the next run. Without that the account isn't connected. */
  signedIn(accountId: string, kept: boolean): Promise<void>
  /** The app didn't let the account in: it needs a person. */
  refused(accountId: string, why: string): Promise<void>
}

export interface PasswordGateDeps {
  appRepo: Pick<AppRepository, 'getTestAccount' | 'updateTestAccount' | 'claimPasswordTry'>
  /** Called once when an account starts to need a person: until it is reconnected, it isn't called again. */
  onNeedsPerson(account: TestAccount, why: string, at: string): Promise<void>
  now?: () => number
}

/** Only the kind of error: its message could hold a login name. */
function logGateProblem(what: string, accountId: string, err: unknown): void {
  console.error(`[evidence] ${what}:`, { accountId, error: err instanceof Error ? err.name : 'error' })
}

export function createPasswordGate({ appRepo, onNeedsPerson, now = Date.now }: PasswordGateDeps): PasswordGate {
  /** Accounts whose try is written down and whose form isn't sent yet, with what may still be typed. Replaced, never changed in place. */
  let granted: ReadonlyMap<string, 'both' | 'login'> = new Map()
  const at = (): string => new Date(now()).toISOString()

  async function needsPerson(account: TestAccount, why: string): Promise<void> {
    if (account.connection === 'needs_reconnect') return
    try {
      const since = at()
      await onNeedsPerson(await recordConnection(appRepo, account.id, { connection: 'needs_reconnect', note: why, at: since }), why, since)
    } catch (err) {
      logGateProblem('Could not record that a test account needs reconnecting', account.id, err)
    }
  }

  return {
    async mayType(accountId, field) {
      const grant = granted.get(accountId)
      if (grant === 'both' || (grant !== undefined && grant === field)) return null
      try {
        const account = await appRepo.getTestAccount(accountId)
        if (account === null) return ACCOUNT_REMOVED
        const why = mayTypePassword(account, now())
        if (why !== null) {
          await needsPerson(account, why)
          return why
        }
        if (!(await appRepo.claimPasswordTry(accountId, account.passwordTriedAt, at()))) return TYPED_ELSEWHERE
      } catch (err) {
        logGateProblem("Could not write down the day's try at a password", accountId, err)
        return TRY_NOT_RECORDED
      }
      granted = new Map(granted).set(accountId, 'both')
      return null
    },
    passwordTyped(accountId) {
      if (granted.has(accountId)) granted = new Map(granted).set(accountId, 'login')
    },
    sent(accountId) {
      granted = new Map([...granted].filter(([id]) => id !== accountId))
    },
    async signedIn(accountId, kept) {
      if (!kept) return
      try {
        await recordConnection(appRepo, accountId, { connection: 'connected', note: null, at: at() })
      } catch (err) {
        logGateProblem('Could not record that a test account is connected', accountId, err)
      }
    },
    async refused(accountId, why) {
      try {
        const account = await appRepo.getTestAccount(accountId)
        if (account !== null) await needsPerson(account, why)
      } catch (err) {
        logGateProblem('Could not record that a test account needs reconnecting', accountId, err)
      }
    },
  }
}
