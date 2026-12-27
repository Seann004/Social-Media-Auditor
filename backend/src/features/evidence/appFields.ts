/** Which controls of a page are sign-in fields and buttons, shared by the check loop and the repeat rule. */
import { SIGN_IN_LOCKOUT } from './appSafetyWords.js'
import type { AppElement, AppView } from './appTypes.js'

/** A submit that signs in. Enter in a credential field would count too, but no action presses Enter. */
export const SIGN_IN_CONTROL = /\b(sign ?in|log ?in)\b/i
/** A button that may send a form when no button says it signs in: for the repeat hint only, never clicked for the AI. */
const SUBMIT_LIKE_BUTTON = /\b(submit|continue)\b/i
/** A button that sends a sign-in form once a password is in it, whatever the app calls it. */
const SENDS_FORM_BUTTON = /\b(submit|continue|next)\b/i
/** A button that signs in with another service ("Continue with Google"), never the form's own sign-in. */
const OTHER_SERVICE_BUTTON = /\b(with|google|apple|facebook|microsoft|github|twitter|x)\b/i
/** A login-name box, by its label. */
const LOGIN_FIELD_NAME = /\b(?:user ?name|e-?mail|log ?in|phone,? (?:or|\/) e-?mail|e-?mail,? (?:or|\/) phone)\b/i
const LOGIN_FIELD_TYPES: (string | null)[] = [null, 'text', 'email']
/** Input types a text or password can be filled into. */
const TEXT_FIELD_TYPES: (string | null)[] = [null, 'text', 'email', 'password', 'search', 'tel', 'url', 'number']

/** A password box, or a text or email box whose label says it takes a login name (ruling A14). */
export function isCredentialField(el: AppElement): boolean {
  if (el.tag !== 'input') return false
  if (el.inputType === 'password') return true
  return LOGIN_FIELD_TYPES.includes(el.inputType) && LOGIN_FIELD_NAME.test(el.name)
}

/** A login-name box shares a form or dialog with a password field, or the page has a password field and no forms (ruling A14b). */
export function besidePasswordField(el: AppElement, view: AppView): boolean {
  const passwords = view.elements.filter((other) => other.inputType === 'password')
  if (passwords.some((other) => other.groupId !== null && other.groupId === el.groupId)) return true
  return el.groupId === null && passwords.length > 0 && passwords.every((other) => other.groupId === null)
}

/** A box that text or a password is filled into. */
export function isTextField(el: AppElement): boolean {
  return (el.tag === 'input' && TEXT_FIELD_TYPES.includes(el.inputType)) || el.tag === 'textarea'
}

const isButton = (el: AppElement): boolean => el.role === 'button' || el.tag === 'button' || el.inputType === 'submit'

/**
 * The button of a form that most likely sends its sign-in: one named like a sign-in first, else one
 * named Submit or Continue. A button that signs in with another service is never chosen.
 */
export function signInButtonOf(buttons: AppElement[]): AppElement | null {
  const own = buttons.filter((el) => isButton(el) && !OTHER_SERVICE_BUTTON.test(el.name))
  return own.find((el) => SIGN_IN_CONTROL.test(el.name)) ?? own.find((el) => SUBMIT_LIKE_BUTTON.test(el.name)) ?? null
}

/** A button about the password itself, like "Show password": it says "password", or what the app calls its password box. */
function isAboutPassword(el: AppElement, view: AppView): boolean {
  const boxes = view.elements.filter((other) => other.inputType === 'password').map((box) => box.name.toLowerCase().replace(/[\s:*]+$/, ''))
  return ['password', ...boxes].some((label) => label !== '' && el.name.toLowerCase().includes(label))
}

/**
 * A click that sends the sign-in form: a control named like a sign-in, or, once a password was filled and not yet sent, the
 * form's Submit, Continue or Next button, or a button the browser sends the password's form with, whatever its name or
 * language. "Show password" and "Continue with Google" never count.
 */
export function sendsSignIn(el: AppElement, view: AppView | null, passwordWaiting: boolean): boolean {
  if (SIGN_IN_CONTROL.test(el.name)) return true
  if (!passwordWaiting || !isButton(el) || OTHER_SERVICE_BUTTON.test(el.name)) return false
  if (SENDS_FORM_BUTTON.test(el.name)) return true
  return el.inputType === 'submit' && view !== null && besidePasswordField(el, view) && !isAboutPassword(el, view)
}

/** The app saying on a sign-in page (a password field, or the account's login address) that it turns sign-in away for now. */
export const saysSignInLockedOut = (view: AppView, onLoginPath: boolean): boolean =>
  (view.hasPasswordField || onLoginPath) && SIGN_IN_LOCKOUT.test(view.text)
