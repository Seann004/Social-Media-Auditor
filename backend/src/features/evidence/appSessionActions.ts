import type { Page } from 'playwright'
import { cardHoverPoint, chooseOption, DEAD_WORLD_ERROR, elementPoint, focusElement, focusOpener, followLink, hoverPoint, markSecretField, opensNewTab, pressLanded, setAside, type Point } from './appRead.js'
import type { AppAction, AppSource, TestAccount } from './appTypes.js'
import { gotoGuarded } from './browser.js'
import { APP_ACTION_TIMEOUT_MS, APP_HOVER_SETTLE_MS, APP_MIN_SECRET_CHARS } from './config.js'
import type { IsolatedWorld } from './pageRead.js'
import { decryptSecret, secretAad, SecretUnreadableError } from './secrets.js'
import type { UrlGuard } from './urlGuard.js'

export type ActionResult = { ok: true; detail: string } | { ok: false; detail: string }
export type SessionAction = Exclude<AppAction, { type: 'finish' } | { type: 'switch_account' } | { type: 'search_help' }>

/** Everything an action needs from its session. Nothing here lets an action read the typed credentials back. */
export interface ActionEnv {
  page: Page
  guard: UrlGuard
  app: AppSource
  account: TestAccount
  secretKey: Buffer
  /** The world of the last read, or null before the first. */
  world(): IsolatedWorld | null
  /** Notes a credential as typed in this session, so that masks and scrubs look for it from then on. */
  remember(secret: string): void
}

export const COVERED = 'The element was covered or had moved, so it was not clicked.'
export const PAGE_CHANGED = 'The page changed before the action, so nothing was done.'

/** The world's document is gone: the page navigated since the last read. */
export class PageChangedError extends Error {
  constructor() {
    super(PAGE_CHANGED)
    this.name = 'PageChangedError'
  }
}

export function isPageChanged(err: unknown): boolean {
  return err instanceof PageChangedError || (err instanceof Error && DEAD_WORLD_ERROR.test(err.message))
}

const OPENED_HERE = 'Clicked. The link opens a new tab, so its page was opened in this one.'
const ok = (detail: string): ActionResult => ({ ok: true, detail })
const fail = (detail: string): ActionResult => ({ ok: false, detail })

function requireWorld(env: ActionEnv): IsolatedWorld {
  const world = env.world()
  if (world === null) throw new PageChangedError()
  return world
}

export const PRESSED_BY_KEYBOARD = 'Pressed by keyboard, as the button was covered.'

export const SET_ASIDE = 'Clicked, with what covered it set aside for that moment.'

/**
 * Clicks the element where a person would: at once when nothing covers it; else after resting the mouse on it, then on the card it
 * sits on (a video shows its controls when hovered). A notice may stay on top: a tab under it is clicked through it, and a menu
 * button is pressed by keyboard. Any other covered control is not pressed, and the notice's own button never is. The safety rules
 * judged the control before this, however it is pressed.
 */
async function clickElement(env: ActionEnv, ref: string, done: string): Promise<ActionResult> {
  const point =
    (await elementPoint(requireWorld(env), ref)) ?? (await pointAfterHover(env, ref, hoverPoint)) ?? (await pointAfterHover(env, ref, cardHoverPoint))
  if (point !== null) {
    await env.page.mouse.click(point.x, point.y)
    return ok(done)
  }
  const world = requireWorld(env)
  const through = await setAside(world, ref)
  if (through !== null) return pressOnly(world, () => env.page.mouse.click(through.x, through.y), SET_ASIDE)
  if (!(await focusOpener(world, ref))) return fail(COVERED)
  return pressOnly(world, () => env.page.keyboard.press('Enter'), PRESSED_BY_KEYBOARD)
}

/** Presses an element that setAside or focusOpener made ready, and puts the page back, also when the press fails. */
async function pressOnly(world: IsolatedWorld, press: () => Promise<void>, done: string): Promise<ActionResult> {
  let hasLanded = false
  try {
    await press()
  } finally {
    // Only this element could take the press, so a page that is gone by now was left by it.
    hasLanded = await pressLanded(world).catch((err: unknown) => {
      if (isPageChanged(err)) return true
      throw err
    })
  }
  return hasLanded ? ok(done) : fail(COVERED)
}

/** Rests the mouse at `where` once, as a person would, for pages that show a control only on hover; then checks again. */
async function pointAfterHover(env: ActionEnv, ref: string, where: (world: IsolatedWorld, ref: string) => Promise<Point | null>): Promise<Point | null> {
  const over = await where(requireWorld(env), ref)
  if (over === null) return null
  await env.page.mouse.move(over.x, over.y)
  await new Promise((resolve) => setTimeout(resolve, APP_HOVER_SETTLE_MS))
  return elementPoint(requireWorld(env), ref)
}

async function typeText(env: ActionEnv, ref: string, text: string): Promise<ActionResult> {
  if (!(await focusElement(requireWorld(env), ref))) return fail('The field could not be used, so nothing was typed.')
  await env.page.keyboard.insertText(text)
  return ok('Typed the text.')
}

/** What an address the app will not load from its address gives: a click on its link may still open it. */
export const REFUSED_ADDRESS = 'The app would not open this page from its address; click the link instead.'
/** Chrome's errors for a server that answered the request but gave no page. */
const REFUSED_BY_SERVER = /net::ERR_(?:FAILED|HTTP_RESPONSE_CODE_FAILURE|INVALID_RESPONSE|EMPTY_RESPONSE)\b/

async function openLink(env: ActionEnv, action: { ref?: string; url?: string }): Promise<ActionResult> {
  if (action.ref !== undefined) {
    // The real address is followed from inside the world: it never leaves it.
    return (await followLink(requireWorld(env), action.ref)) ? ok('Followed the link.') : fail('The link could not be followed.')
  }
  if (action.url === undefined) return fail('No link was named.')
  let target: string
  try {
    target = new URL(action.url, env.page.url()).href
  } catch {
    return fail('That is not a valid address.')
  }
  let navigation: Awaited<ReturnType<typeof gotoGuarded>>
  try {
    navigation = await gotoGuarded(env.page, target, env.guard, APP_ACTION_TIMEOUT_MS)
  } catch (err) {
    // The server would not give the page for its address (some apps answer some of their own pages only to a click). A name
    // that does not resolve, a lost connection or a redirect that cut the load short is another failure, left as it is.
    if (err instanceof Error && REFUSED_BY_SERVER.test(err.message)) return fail(REFUSED_ADDRESS)
    throw err
  }
  return navigation.blockedReason === null ? ok('Opened the address.') : fail(navigation.blockedReason)
}

async function goBack(env: ActionEnv): Promise<ActionResult> {
  const before = env.page.url()
  const response = await env.page.goBack({ waitUntil: 'domcontentloaded', timeout: APP_ACTION_TIMEOUT_MS })
  return response === null && env.page.url() === before ? fail('There is no earlier page.') : ok('Went back.')
}

const handleForm = (text: string): string => text.trim().replace(/^@/, '').toLowerCase()

/**
 * Whether a typed value is masked and scrubbed from then on. The password always is. A login name is
 * too unless it is shorter than APP_MIN_SECRET_CHARS or is one of the account's own handles: the handle
 * shows all over the account's own pages, and hiding it there would only lose evidence.
 */
function isKeptSecret(account: TestAccount, field: 'login' | 'password', value: string): boolean {
  if (field === 'password') return true
  if (Array.from(value).length < APP_MIN_SECRET_CHARS) return false
  return !account.handles.some((handle) => handleForm(handle) === handleForm(value))
}

/**
 * Types the account's login name or password into the field. The password is decrypted here and
 * nowhere else. Whatever goes wrong, the result names the account and the field and nothing
 * else: an error's own message could hold what was typed, so it is neither returned nor logged.
 */
async function fillCredential(env: ActionEnv, action: Extract<SessionAction, { type: 'fill_credential' }>): Promise<ActionResult> {
  const { account } = env
  const what = action.field === 'login' ? 'login name' : 'password'
  try {
    if (action.account.trim().toLowerCase() !== account.label.trim().toLowerCase()) {
      return fail(`This session belongs to ${account.label}, so another account's ${what} was not filled.`)
    }
    const value =
      action.field === 'login'
        ? account.loginName
        : decryptSecret(account.passwordCiphertext, env.secretKey, secretAad(account.projectId, account.id))
    if (isKeptSecret(account, action.field, value)) env.remember(value)
    const world = requireWorld(env)
    if (!(await focusElement(world, action.ref))) return fail(`Filling the ${what} of ${account.label} failed.`)
    await markSecretField(world, action.ref)
    await env.page.keyboard.press('ControlOrMeta+a')
    await env.page.keyboard.insertText(value)
    return ok(`Filled the ${what} of ${account.label}.`)
  } catch (err) {
    if (err instanceof SecretUnreadableError) return fail(`The saved password of ${account.label} can't be read. Enter it again.`)
    return fail(`Filling the ${what} of ${account.label} failed.`)
  }
}

/** Carries out one action on the page, with no waiting after it. Throws when the page cannot be worked with. */
export async function perform(env: ActionEnv, action: SessionAction): Promise<ActionResult> {
  switch (action.type) {
    case 'click':
      // New tabs are closed as they open, so a click on such a link would seem to do nothing.
      if (await opensNewTab(requireWorld(env), action.ref)) {
        return (await followLink(requireWorld(env), action.ref)) ? ok(OPENED_HERE) : fail('The link could not be followed.')
      }
      return clickElement(env, action.ref, 'Clicked.')
    case 'toggle':
      return clickElement(env, action.ref, 'Toggled.')
    case 'type':
      return typeText(env, action.ref, action.text)
    case 'select':
      return (await chooseOption(requireWorld(env), action.ref, action.option)) ? ok('Chose the option.') : fail('That option could not be chosen.')
    case 'open_link':
      return openLink(env, action)
    case 'back':
      return goBack(env)
    case 'fill_credential':
      return fillCredential(env, action)
  }
}
