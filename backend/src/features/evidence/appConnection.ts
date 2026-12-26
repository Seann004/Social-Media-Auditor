/**
 * Whether a test account is signed in, read from two pages: the app's start page as a visitor sees it, and as the account
 * does. No app is known by name: what counts is that visitors are asked to log in and the account is not.
 */
import { detectBlock } from './appSafetyBlock.js'
import { LOGIN_PATH } from './appSafetyWords.js'
import type { AppRepository } from './appRepository.js'
import type { AccountConnection, AppElement, AppView, TestAccount } from './appTypes.js'

export type SignInState = 'connected' | 'signed_out' | 'unsure'

/** `unsure` always says why. */
export interface SignInCheck {
  state: SignInState
  note: string | null
}

export const SIGNED_OUT: SignInCheck = Object.freeze({ state: 'signed_out', note: 'The app asks this account to log in.' })
const EMPTY_PAGE = "The app's page was empty."
const TOO_LITTLE = "The app's page showed too little to tell."
const NOTHING_TO_COMPARE = "This app shows visitors no log-in, so SafetyAudit can't tell."
const ON_LOG_IN_ADDRESS = "The app stayed on its log-in address, so SafetyAudit can't tell."

/** A way to sign in, by its whole name: "Log in", "Log in with phone", "Log into App". Never "Login activity". */
const SIGN_IN_OFFER = /^(?:log|sign) ?in(?:to\b.*| (?:to|with|or|now|here)\b.*)?$/i
/** What an app offers an account it remembers but has signed out: "Continue as sam". */
const REMEMBERED_ACCOUNT = /^(?:continue|(?:log|sign) ?in) as\b/i
/** An error page has a button or two; the start page of an app someone is signed in to has more. */
const FEWEST_CONTROLS = 3

export const unsure = (note: string): SignInCheck => ({ state: 'unsure', note })

const nameOf = (el: AppElement): string => el.name.trim().replace(/\s+/g, ' ')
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
  const names = view.elements.filter(isPressable).map(nameOf).filter((name) => SIGN_IN_OFFER.test(name))
  return [...new Set(names.map((name) => name.toLowerCase()))]
}

/** A password field with a way to sign in, or on the app's log-in address. A page to change the password is none. */
export function showsSignInForm(view: AppView): boolean {
  return view.hasPasswordField && (isOnLogInAddress(view) || signInOffers(view).length > 0)
}

/** A page with next to nothing to press, and no pop-up that hides the rest: an error page, or one still drawing. */
function showsTooLittle(view: AppView): boolean {
  return view.elements.length < FEWEST_CONTROLS && !view.elements.some(isDialog)
}

/** Compares the app's start page as a visitor sees it with the account's own. */
export function looksSignedIn(visitor: AppView, account: AppView): SignInCheck {
  if (showsSignInForm(account)) return SIGNED_OUT
  const block = detectBlock(account)
  if (block !== null) return unsure(block)
  if (account.hasPasswordField || account.elements.some((el) => isPressable(el) && REMEMBERED_ACCOUNT.test(nameOf(el)))) return SIGNED_OUT
  if (account.elements.length === 0 && account.text.trim() === '') return unsure(EMPTY_PAGE)
  const visitorOffers = signInOffers(visitor)
  if (visitorOffers.length === 0 && !visitor.hasPasswordField) return unsure(NOTHING_TO_COMPARE)
  if (signInOffers(account).some((offer) => visitorOffers.includes(offer))) return SIGNED_OUT
  if (isOnLogInAddress(account)) return unsure(ON_LOG_IN_ADDRESS)
  return showsTooLittle(account) ? unsure(TOO_LITTLE) : { state: 'connected', note: null }
}

/** Writes down whether the account is signed in. The last good time stays when it isn't, and so does the day its password was typed. */
export async function recordConnection(
  appRepo: Pick<AppRepository, 'updateTestAccount'>,
  accountId: string,
  { connection, note, at }: { connection: AccountConnection; note: string | null; at: string },
): Promise<TestAccount> {
  return appRepo.updateTestAccount(accountId, { connection, connectionNote: note, ...(connection === 'connected' ? { connectionCheckedAt: at } : {}) })
}
