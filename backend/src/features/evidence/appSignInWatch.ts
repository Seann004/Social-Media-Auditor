/**
 * Follows the sign-ins one check sends until the app's answer is clear, and passes the answer on: to the session pool, which
 * keeps a sign-in only while its account is signed in, and to the password gate, which lets a password be typed once a day.
 */
import { wait } from '../../lib/groq.js'
import { isLogInPage, showsSignInForm, signInAnswer, signInOffers, type PasswordGate } from './appConnection.js'
import { besidePasswordField, isCredentialField, sendsSignIn } from './appFields.js'
import type { AppSessionPool } from './appSession.js'
import type { AgentAccount, AppAction, AppElement, AppView } from './appTypes.js'
import { SIGN_IN_POLL_MS } from './config.js'

const NOT_A_CREDENTIAL_FIELD = 'A login name or password only goes into a sign-in name or password field.'
const NOT_THE_SIGN_IN_FORM = 'A login name only goes into the sign-in form, next to its password field.'

export const unusableReason = (label: string, why: string): string => `${label} can't be used in this run: ${why}`

/** A sentence as the end of another one: "The app asks for a code." becomes "the app asks for a code". */
export const asClause = (sentence: string): string => sentence.replace(/^(?:The|This)\b/, (word) => word.toLowerCase()).replace(/\.$/, '')

/**
 * Whether a page with a password field is a log-in. An app may also ask an account that is signed in for its password, before
 * it shows or changes something: for that account only the sign-in form is a log-in.
 */
export const asksToLogIn = (view: AppView, isSignedIn: boolean): boolean => view.hasPasswordField && (!isSignedIn || showsSignInForm(view))

/**
 * The checks the check loop makes before the safety rules: an unusable account signs in no more (ruling A19), also not by a
 * form's "Continue" that still holds its password, and credentials go only into credential fields (rulings A14, A14b) of a
 * page that asks the account to log in. Null when none applies.
 */
export function credentialRefusal(
  action: AppAction,
  el: AppElement | null,
  view: AppView | null,
  who: AgentAccount | null,
  { unusable, isSignedIn }: { unusable: string | null; isSignedIn: boolean },
): string | null {
  const signingIn = action.type === 'fill_credential' || (action.type === 'click' && el !== null && sendsSignIn(el, view, view?.hasPasswordField === true))
  if (signingIn && who !== null && unusable !== null) return unusableReason(who.label, unusable)
  if (action.type !== 'fill_credential' || el === null) return null
  if (!isCredentialField(el)) return NOT_A_CREDENTIAL_FIELD
  if (action.field === 'login' && view !== null && !besidePasswordField(el, view)) return NOT_THE_SIGN_IN_FORM
  if (who !== null && view !== null && !asksToLogIn(view, isSignedIn)) return `${who.label} is signed in and this page is no log-in, so its login name and password aren't typed here.`
  return null
}

/** Whether a click on a sign-in button that reported a failure may still have sent the form: the page is another one, or its form is gone. */
export const mayHaveSent = (before: AppView | null, after: AppView | null): boolean =>
  before === null || after === null || after.url !== before.url || !after.hasPasswordField

export interface SignInWatch {
  /** The first page of an account's session in a check. Returns whether the account is signed in there; a page that can't tell changes nothing. */
  opened(who: AgentAccount, view: AppView): boolean
  /** Why this may not be typed for the account, as the reason of the refused step, or null. The account is then set aside for the run. */
  mayType(who: AgentAccount, field: 'login' | 'password'): Promise<string | null>
  /** The account's password is in its field. */
  passwordTyped(who: AgentAccount): void
  /** The form with the account's password was sent. */
  sent(who: AgentAccount): void
  /** The page once the app has answered, or once `waitMs` is over: a form that still shows, or an empty page, may only be slow. */
  answered(who: AgentAccount, first: AppView | null): Promise<AppView | null>
  /**
   * Passes on what the page answers to a form that was sent; null while that isn't clear, or when none was. `waited`: a page a
   * person can clear had its time, so it now counts as refused. A refused account is set aside when there is a gate.
   */
  settle(who: AgentAccount, view: AppView, waited: boolean): Promise<'signed_in' | 'refused' | null>
  /** The app asks the account to log in, and it couldn't be signed in: it is set aside for the run, and needs a person. `why`: a sentence. */
  needsPerson(who: AgentAccount, why: string): Promise<void>
}

export interface SignInWatchDeps {
  pool: Pick<AppSessionPool, 'isSignedIn' | 'markUnusable' | 'noteSignedIn' | 'saveSignIns'>
  /** Without it, any number of tries is allowed, and an account is not recorded as connected or refused. */
  gate?: PasswordGate
  /** Whether the page is on the address the account's password was typed on. */
  onLogInPath(who: AgentAccount, view: AppView): boolean
  /** Reads the page in use again. Null when it can't be read. */
  read(): Promise<AppView | null>
  /** How long the app may take to answer. Default 0: the page as it is decides. */
  waitMs?: number
  /** For tests. */
  pollMs?: number
  signal: AbortSignal
}

export function createSignInWatch({ pool, gate, onLogInPath, read, waitMs = 0, pollMs = SIGN_IN_POLL_MS, signal }: SignInWatchDeps): SignInWatch {
  /** Accounts whose form was sent and not answered yet. Replaced, never changed in place. */
  let unanswered: ReadonlySet<string> = new Set()
  const stateOf = (who: AgentAccount, view: AppView | null) => (view === null ? 'unclear' : signInAnswer(view, onLogInPath(who, view)).state)

  async function needsPerson(who: AgentAccount, why: string): Promise<void> {
    pool.noteSignedIn(who.id, false)
    pool.markUnusable(who.id, asClause(why))
    await gate?.refused(who.id, why)
  }

  return {
    opened(who, view) {
      const { state } = signInAnswer(view, false)
      const asks = state === 'still_asks' || (state === 'signed_in' && (isLogInPage(view) || asksToLogIn(view, pool.isSignedIn(who.id))))
      const looksIn = state === 'signed_in' && !asks && signInOffers(view).length === 0
      if (looksIn || asks) pool.noteSignedIn(who.id, looksIn)
      return looksIn
    },
    async mayType(who, field) {
      const why = (await gate?.mayType(who.id, field)) ?? null
      if (why === null) return null
      pool.markUnusable(who.id, asClause(why))
      return unusableReason(who.label, asClause(why))
    },
    passwordTyped: (who) => gate?.passwordTyped(who.id),
    sent(who) {
      unanswered = new Set(unanswered).add(who.id)
      gate?.sent(who.id)
    },
    async answered(who, first) {
      const deadline = Date.now() + waitMs
      let now = first
      while (['still_asks', 'unclear'].includes(stateOf(who, now)) && Date.now() < deadline && !signal.aborted) {
        await wait(pollMs, signal).catch(() => undefined)
        now = await read()
      }
      return now
    },
    async settle(who, view, waited) {
      if (!unanswered.has(who.id)) return null
      const answer = signInAnswer(view, onLogInPath(who, view))
      if (answer.state === 'unclear' || (answer.state === 'check' && !waited)) return null
      unanswered = new Set([...unanswered].filter((id) => id !== who.id))
      if (answer.state === 'signed_in') {
        pool.noteSignedIn(who.id, true)
        const kept = await pool.saveSignIns()
        await gate?.signedIn(who.id, kept.has(who.id))
        return 'signed_in'
      }
      if (gate !== undefined && answer.why !== null) await needsPerson(who, answer.why)
      else pool.noteSignedIn(who.id, false)
      return 'refused'
    },
    needsPerson,
  }
}
