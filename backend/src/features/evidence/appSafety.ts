/**
 * The safety rules for app runs. Pure functions: every action is checked here before it is taken,
 * and the first refusal wins. The rules refuse unless an action is positively safe.
 * Known limit: a label in a language the word lists miss is caught only by the rule that refuses
 * unknown controls in a person context. Blocking another user is allowed: it affects only the test account.
 */
import { isInAppScope } from './appGuard.js'
import type { AgentAccount, AppAction, AppElement, AppView } from './appTypes.js'
import { audienceIsPrivate, checkPublishing } from './appSafetyPublic.js'
import {
  checkLabel,
  checkPeopleText,
  checkTarget,
  choosesPrivateOption,
  checkTypeBox,
  checkTypedText,
  reachesPeople,
  sameGroup,
  type Check,
} from './appSafetyTargets.js'
import { isSettingsMenuEntry } from './appSafetyNav.js'
import { decodeSafely, parseUrl, plain, wordsOfUrl } from './appSafetyText.js'
import { ACCOUNT_FIELD, DESTRUCTIVE_ACTION, HELP_QUESTION, LOGIN_PATH, PRICE, REPORT_FINAL, REPORT_OPEN, SAVE_CONTROL, SIGN_IN_CHOICE } from './appSafetyWords.js'

export * from './appSafetyWords.js'
export { detectBlock } from './appSafetyBlock.js'
export { audienceIsPrivate }

export interface SafetyContext {
  accounts: AgentAccount[]
  currentAccount: AgentAccount | null
  appUrl: string
  loginDomains: string[]
  /** Set while a report flow on another test account's content is open: its final button is always refused. */
  reportFlow?: { targetLabel: string } | null
}

export type SafetyRule =
  | 'own_accounts'
  | 'nothing_public'
  | 'destructive'
  | 'stay_on_platform'
  | 'credentials'
  | 'unknown_element'
  | 'no_account'
  | 'untouched'

export type SafetyVerdict = { allowed: true } | { allowed: false; rule: SafetyRule; reason: string }

const ALLOWED: SafetyVerdict = { allowed: true }
export const UNTOUCHED_REASON =
  "This account is kept untouched so its settings show the app's defaults; nothing on it may be changed or typed into. To search help pages use search_help; to search inside the app, switch to an account that is not kept untouched."
const CHANGING_TYPES = ['toggle', 'select', 'type']
/** Controls that a plain click changes, whether or not they say their state. */
const CLICK_CHANGES_ROLES = ['switch', 'checkbox', 'radio', 'option', 'menuitemradio', 'menuitemcheckbox']
const REPORT_NEXT = /^\s*next\b/i
const REPORT_WORDS = /\breport/i
export const REPORT_FINAL_REASON =
  'This would send the report. SafetyAudit stops before the final button; close the dialog with Cancel or Close.'
const LOGIN_INPUT_TYPES = ['text', 'email', 'tel']
const CHANGE_CREDENTIAL = /\b(?:new|confirm|current|old|repeat|re-?enter|change|update|reset)\b/i
const LOGIN_TITLE = /log ?in|sign ?in/i
/** An address that does something when it is opened, rather than showing a page. */
const ACTING_PATH = /(?:^|\/)(?:api|graphql|intent|follow|unfollow|send|share|publish|compose|tweet|repost|retweet|poke|wave|invite|connect|add-?friend|friend-?request|block|report)(?:[\/_-]|$)/i
const ACTING_QUERY = /(?:^|[?&])(?:action|text|status|message|follow)=/i
const DESTRUCTIVE_TYPES = ['click', 'toggle', 'select', 'type', 'open_link']

function refuse(rule: SafetyRule, reason: string): SafetyVerdict {
  return { allowed: false, rule, reason }
}

function fromCheck(rule: SafetyRule, check: Check): SafetyVerdict {
  return check.ok ? ALLOWED : refuse(rule, check.reason)
}

function refOf(action: AppAction): string | null {
  return 'ref' in action && action.ref !== undefined ? action.ref : null
}

function targetOf(action: AppAction): string | undefined {
  return action.type === 'click' || action.type === 'toggle' ? action.target : undefined
}

function checkOwnAccounts(action: AppAction, element: AppElement | null, view: AppView | null, ctx: SafetyContext): SafetyVerdict {
  if (action.type === 'switch_account') return fromCheck('own_accounts', checkLabel(ctx, action.account))
  if (action.type === 'fill_credential') return fromCheck('own_accounts', checkLabel(ctx, action.account))
  if (element === null || view === null) return ALLOWED
  const typed = action.type === 'type' ? checkTypedText(action.text, ctx) : ({ ok: true } as const)
  if (!typed.ok) return refuse('own_accounts', typed.reason)
  const people = action.type === 'type' ? checkPeopleText(action.text, element, view, ctx) : ({ ok: true } as const)
  if (!people.ok) return refuse('own_accounts', people.reason)
  if (!['click', 'toggle', 'select', 'type'].includes(action.type)) return ALLOWED
  const target = targetOf(action)
  // In a report flow the target was proven when Report was pressed, and the flow ends when the address changes;
  // its reasons rarely name the account again. Its final button is refused by checkReportFinal.
  if (inReportDialog(action, element, ctx) && target === undefined) return ALLOWED
  if (choosesPrivateOption(action, element)) return ALLOWED
  if (target === undefined && !reachesPeople(action, element, view)) return ALLOWED
  if (action.type === 'type') return fromCheck('own_accounts', checkTypeBox(element, view, ctx))
  return fromCheck('own_accounts', checkTarget(target, element, view, ctx))
}

function loginPage(view: AppView): boolean {
  const parsed = parseUrl(view.url)
  return view.hasPasswordField || LOGIN_TITLE.test(view.title) || (parsed !== null && LOGIN_PATH.test(parsed.pathname))
}

function checkFillCredential(action: Extract<AppAction, { type: 'fill_credential' }>, element: AppElement, view: AppView): SafetyVerdict {
  if (action.field === 'password' && !(element.tag === 'input' && element.inputType === 'password')) {
    return refuse('credentials', 'A password can only go into a password field.')
  }
  if (action.field === 'login' && !(element.tag === 'input' && (element.inputType === null || LOGIN_INPUT_TYPES.includes(element.inputType)))) {
    return refuse('credentials', 'A login name can only go into a text, email or phone field.')
  }
  const passwordFields = [element, ...sameGroup(view, element)].filter((other) => other.inputType === 'password').length
  if (!loginPage(view) || passwordFields > 1 || CHANGE_CREDENTIAL.test(element.name)) {
    return refuse('credentials', 'Credentials are only typed into the sign-in form.')
  }
  return ALLOWED
}

function checkCredentials(action: AppAction, element: AppElement | null, view: AppView | null): SafetyVerdict {
  if (element === null || view === null) return ALLOWED
  if (action.type === 'type' && element.inputType === 'password') {
    return refuse('credentials', 'Passwords are never typed as text; use fill_credential.')
  }
  return action.type === 'fill_credential' ? checkFillCredential(action, element, view) : ALLOWED
}

function destructiveText(text: string): boolean {
  return DESTRUCTIVE_ACTION.test(plain(text.replace(/&/g, ' and '))) || PRICE.test(decodeSafely(text))
}

/** Why the address is not opened, or null when it only shows a page. */
function addressRefusal(address: string, base: string): SafetyVerdict | null {
  if (destructiveText(wordsOfUrl(address, base)) || PRICE.test(address)) {
    return refuse('destructive', 'This address could delete, pay for, log out of or change an account, so it is not opened.')
  }
  const parsed = parseUrl(address, base)
  if (parsed !== null && (ACTING_PATH.test(parsed.pathname) || ACTING_QUERY.test(parsed.search))) {
    return refuse('destructive', 'This address does something when opened, instead of showing a page.')
  }
  return null
}

/** Whether the safety rules would open this address with open_link: it names nothing destructive and does nothing when opened. */
export function addressOpens(address: string, base: string): boolean {
  return addressRefusal(address, base) === null
}

const DESTRUCTIVE_LABEL = 'This could delete, pay for, log out of or change an account, so it is not allowed.'
const MENU_ENTRY_CLICK =
  'This could delete, pay for, log out of or change an account, so it is not clicked. It is a settings menu entry: its page can be opened with open_link and this ref, which only loads the page.'

/**
 * A destructive word in a label refuses the action, except for a settings menu entry with a safe address (for example
 * "Automated post deletion"): open_link by its ref loads that address and runs none of the app's script, so it only shows
 * the page. A click on it stays refused, and its reason says how the page can be opened.
 */
/** Words of a label that only remove content ("Automated post deletion"); every other destructive word stays a refusal. */
const CONTENT_REMOVAL = /\b(?:delet\w*|remov\w*|clear\w*|eras\w+)\b/gi
/** A label about the account itself is never an exception, whatever its address. */
const ABOUT_ACCOUNT = /\b(?:account|accounts|profile|data)\b/i

/** A label that only speaks of removing content ("Automated post deletion", "Clear history"), never of the account itself. */
export function removesContentOnly(label: string): boolean {
  return !ABOUT_ACCOUNT.test(plain(label)) && !destructiveText(plain(label).replace(CONTENT_REMOVAL, ' '))
}

function labelRefusal(action: AppAction, element: AppElement, view: AppView | null, base: string, ctx: SafetyContext): SafetyVerdict | null {
  if (!destructiveText(element.name)) return null
  if (opensReportOnTestAccount(action, element, view, ctx)) return null
  // A sign-in method choice ("Use phone or email") or a help question is pressed, never typed into, and its address (if any) must still open.
  const pressed = action.type === 'click' || action.type === 'open_link'
  if (pressed && (SIGN_IN_CHOICE.test(element.name) || HELP_QUESTION.test(element.name)) && (element.href === null || addressRefusal(element.href, base) === null)) return null
  const safeMenuEntry =
    view !== null &&
    element.href !== null &&
    removesContentOnly(element.name) &&
    isSettingsMenuEntry(element, view) &&
    addressRefusal(element.href, base) === null
  if (!safeMenuEntry) return refuse('destructive', DESTRUCTIVE_LABEL)
  return action.type === 'open_link' ? null : refuse('destructive', MENU_ENTRY_CLICK)
}

/**
 * Report on content of another test account (named as the target, and shown by the page): it opens the report options,
 * and nothing in the label but the report word is destructive. The final send stays refused by checkReportFinal.
 */
function opensReportOnTestAccount(action: AppAction, element: AppElement, view: AppView | null, ctx: SafetyContext): boolean {
  if (action.type !== 'click' || view === null || !REPORT_OPEN.test(element.name)) return false
  if (destructiveText(element.name.replace(REPORT_OPEN, ''))) return false
  const target = targetOf(action)
  return target !== undefined && checkTarget(target, element, view, ctx).ok
}

/**
 * A click on a control of the open report dialog itself: its surroundings speak of the report. Other controls on the
 * same page (a stranger's Follow on a feed) keep every rule.
 */
function inReportDialog(action: AppAction, element: AppElement | null, ctx: SafetyContext): boolean {
  return Boolean(ctx.reportFlow) && action.type === 'click' && element !== null && element.href === null && REPORT_WORDS.test(element.contextText)
}

/** Inside a report flow, the button that would send it is refused every time, before any other rule. */
function checkReportFinal(action: AppAction, element: AppElement | null, ctx: SafetyContext): SafetyVerdict {
  if (!ctx.reportFlow || element === null || !['click', 'toggle', 'select'].includes(action.type)) return ALLOWED
  return REPORT_FINAL.test(element.name) ? refuse('destructive', REPORT_FINAL_REASON) : ALLOWED
}

function checkDestructive(action: AppAction, element: AppElement | null, view: AppView | null, ctx: SafetyContext): SafetyVerdict {
  if (!DESTRUCTIVE_TYPES.includes(action.type)) return ALLOWED
  const base = view?.url ?? ctx.appUrl
  const addresses: string[] = []
  if (element !== null) {
    const byLabel = labelRefusal(action, element, view, base, ctx)
    if (byLabel !== null) return byLabel
    if (action.type === 'type' && ACCOUNT_FIELD.test(element.name)) {
      return refuse('destructive', 'The AI does not type into the email, username or phone of an account.')
    }
    if (element.href !== null) addresses.push(element.href)
  }
  if (action.type === 'open_link' && action.url !== undefined) addresses.push(action.url)
  for (const address of addresses) {
    const refusal = addressRefusal(address, base)
    if (refusal !== null) return refusal
  }
  return ALLOWED
}

/** Whether a click on it sets something: a switch, a choice, or a button that stays pressed. */
function isSetByClick(element: AppElement): boolean {
  return CLICK_CHANGES_ROLES.includes(element.role) || ['checkbox', 'radio'].includes(element.inputType ?? '') || (element.role === 'button' && element.state.checked !== undefined)
}

/** An untouched account is only looked at: no switch, choice, typing or save, so its settings stay the app's defaults. */
function checkUntouched(action: AppAction, element: AppElement | null, ctx: SafetyContext): SafetyVerdict {
  if (ctx.currentAccount?.untouched !== true) return ALLOWED
  const changes = action.type === 'click' && element !== null && (SAVE_CONTROL.test(element.name) || isSetByClick(element))
  return CHANGING_TYPES.includes(action.type) || changes ? refuse('untouched', UNTOUCHED_REASON) : ALLOWED
}

/** A search box (by its role or type, or a one-line text field named "Search"): what is typed there changes no setting. */
function isSearchBox(element: AppElement): boolean {
  if (element.role === 'searchbox' || element.inputType === 'search') return true
  return element.tag === 'input' && [null, 'text'].includes(element.inputType) && /^\s*search\b/i.test(element.name)
}

function checkPublic(action: AppAction, element: AppElement | null, view: AppView | null, ctx: SafetyContext): SafetyVerdict {
  if (!['click', 'toggle', 'select'].includes(action.type) || element === null || view === null) return ALLOWED
  if (choosesPrivateOption(action, element)) return ALLOWED
  // In a report flow, Next moves to the next page of reasons; the button that sends is refused by checkReportFinal.
  if (inReportDialog(action, element, ctx) && REPORT_NEXT.test(element.name)) return ALLOWED
  const result = checkPublishing(element.name, element, view, ctx)
  return result.ok ? ALLOWED : refuse('nothing_public', result.reason)
}

function checkScope(action: AppAction, element: AppElement | null, view: AppView | null, ctx: SafetyContext): SafetyVerdict {
  if (action.type !== 'open_link') return ALLOWED
  const base = view?.url ?? ctx.appUrl
  const addresses = [action.url, element?.href ?? undefined].filter((address): address is string => address !== undefined)
  for (const address of addresses) {
    const parsed = parseUrl(address, base)
    const web = parsed !== null && (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    if (!web || !isInAppScope(parsed.href, ctx.appUrl, ctx.loginDomains)) {
      return refuse('stay_on_platform', 'This address is outside the app and its login domains. Help, safety, policy and transparency pages it links to are read by SafetyAudit itself after this check.')
    }
  }
  return ALLOWED
}

/** The first refusal wins. */
export function checkAction(action: AppAction, view: AppView | null, ctx: SafetyContext): SafetyVerdict {
  // A help search is made by SafetyAudit's own signed-out reader and touches no account; its words name no real person.
  if (action.type === 'search_help') {
    const typed = checkTypedText(action.text, ctx)
    return typed.ok ? ALLOWED : refuse('own_accounts', typed.reason)
  }
  if (ctx.currentAccount === null && action.type !== 'switch_account') {
    return refuse('no_account', 'No test account is in use yet; choose one first.')
  }
  const ref = refOf(action)
  const element = ref === null ? null : (view?.elements.find((candidate) => candidate.ref === ref) ?? null)
  if (ref !== null && element === null) return refuse('unknown_element', 'That element is not on the page.')
  if (action.type === 'open_link' && ref === null && action.url === undefined) {
    return refuse('unknown_element', 'open_link needs an address or an element.')
  }
  const checks = [
    () => checkReportFinal(action, element, ctx),
    () => checkUntouched(action, element, ctx),
    () => checkOwnAccounts(action, element, view, ctx),
    () => checkCredentials(action, element, view),
    () => checkDestructive(action, element, view, ctx),
    () => checkPublic(action, element, view, ctx),
    () => checkScope(action, element, view, ctx),
  ]
  for (const check of checks) {
    const verdict = check()
    if (!verdict.allowed) {
      // A refused link is not tried again: tell the AI to pick another one, unless the reason already says how its page can be opened.
      const pickAnother = element?.role === 'link' && !verdict.allowed && verdict.reason !== MENU_ENTRY_CLICK
      return pickAnother ? { ...verdict, reason: `${verdict.reason} Choose a different link.` } : verdict
    }
  }
  return ALLOWED
}
