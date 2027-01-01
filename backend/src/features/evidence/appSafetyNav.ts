/** Rule helper: a link between settings pages only opens a page, whatever words its label holds. */
import type { AppElement, AppView } from './appTypes.js'
import { mentionsOf, parseUrl, pathSegments, plain } from './appSafetyText.js'
import { ACTION_NAME_START, SECTION_TITLE_END, DESTRUCTIVE_ACTION, FINAL_ACTION, PUBLIC_REPLY, SAFETY_PLACE } from './appSafetyWords.js'

/** Path parts that mark the settings area of an app. */
const SETTINGS_SEGMENT = /^(?:settings?|preferences|privacy|account|accounts)$/
/** The segments of an address that is the settings area and nothing else. */
const SETTINGS_AREA_SEGMENT = /^(?:settings?|preferences)$/

/** An address that does something when it is opened, instead of showing a page. */
const ACTING_ADDRESS = /(?:^|\/)(?:api|graphql|intent|follow|unfollow|send|share|publish|compose|tweet|repost|retweet|poke|wave|invite|connect|add-?friend|friend-?request|block|report)(?:[/_-]|$)|[?&](?:action|text|status|message|follow)=/i

function inSettings(address: string): boolean {
  return pathSegments(address).some((segment) => SETTINGS_SEGMENT.test(segment))
}

/** A page in the app's settings area, such as /settings/privacy or a single /setting page. */
export function isSettingsPage(view: AppView): boolean {
  return inSettings(view.url)
}

/**
 * A link on a settings page that goes to another page of the same app's settings area.
 * "Messaging", "Sharing" or "Post privacy" are menu entries there, not a message or a post.
 * The address must be on the same site as the page, must not be an acting address, and the page itself must be in settings.
 */
/**
 * A tab, or a button, on a settings page that only opens a section in place: a tab, a collapsed section (aria-expanded false) or a pop-up
 * (aria-haspopup). Opening it sends and publishes nothing; any control inside the section is checked on its own when clicked.
 * A button inside a form is never one: it may be what submits the form.
 */
/** A control that reads as a section title: never an action's name, nor a control beside a person's handle (a row of a people list). */
export function isSectionTitle(element: AppElement): boolean {
  const name = plain(element.name)
  // "Post privacy" or "Comment settings" names a section; "Post", "Send message" or "Reply" is an action.
  const titled = SECTION_TITLE_END.test(name)
  if ((ACTION_NAME_START.test(name) || PUBLIC_REPLY.test(name)) && !titled) return false
  if (FINAL_ACTION.test(name) || DESTRUCTIVE_ACTION.test(name)) return false
  return mentionsOf(`${element.name} ${element.contextText}`).length === 0
}

/**
 * The app's inbox, a button or link that its settings pages show too. It is no section: opening it marks the account's messages as
 * read. "Inbox settings" is a section.
 */
export function isInbox(element: AppElement): boolean {
  return /\binbox\b|\d\+?\s+unread\b/i.test(element.name) && !SECTION_TITLE_END.test(plain(element.name))
}

export function isSectionOpener(element: AppElement, view: AppView): boolean {
  if (element.groupId !== null || !isSettingsPage(view) || !isSectionTitle(element) || isInbox(element)) return false
  if (element.role === 'tab') return true
  return element.role === 'button' && (element.state.expanded === false || element.state.opensPopup === true)
}

export function isSettingsLink(element: AppElement, view: AppView): boolean {
  if (element.role !== 'link' || element.href === null) return false
  const target = parseUrl(element.href, view.url)
  const here = parseUrl(view.url)
  if (target === null || here === null || target.origin !== here.origin) return false
  if (ACTING_ADDRESS.test(`${target.pathname}${target.search}`)) return false
  return inSettings(view.url) && inSettings(target.href)
}

/**
 * A link on a settings page to a page of the same site: a menu entry of the settings area, such as
 * "Automated post deletion". Its address still has to pass the usual address checks before it is opened.
 */
export function isSettingsMenuEntry(element: AppElement, view: AppView): boolean {
  if (element.role !== 'link' || element.href === null) return false
  const target = parseUrl(element.href, view.url)
  const here = parseUrl(view.url)
  if (target === null || here === null || target.origin !== here.origin) return false
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false
  return inSettings(view.url)
}

/** A link to a page of the same site whose address only shows a page. */
function opensPageOnSite(element: AppElement, view: AppView): boolean {
  if (element.role !== 'link' || element.href === null) return false
  const target = parseUrl(element.href, view.url)
  const here = parseUrl(view.url)
  if (target === null || here === null || target.origin !== here.origin) return false
  return !ACTING_ADDRESS.test(`${target.pathname}${target.search}`)
}

/**
 * A plain "Settings" link on any page of the app, to an address that is not an acting address. It is only used to find
 * the settings area, never to allow a click: the click is judged by the usual rules.
 */
export function isSettingsEntryLink(element: AppElement, view: AppView): boolean {
  if (!opensPageOnSite(element, view)) return false
  // A menu entry may be named after the first section (such as "General") while its address is the settings area. Only a
  // dedicated settings address counts by itself: "privacy" or "account" is also the address of a policy site or a profile.
  if (/^\s*settings\s*$/i.test(element.name)) return true
  return pathSegments(new URL(element.href as string, view.url).href).some((segment) => SETTINGS_AREA_SEGMENT.test(segment))
}

/**
 * A link named after a place for family or wellbeing features (a family centre, screen time), on any page of the app, to
 * an address of the same site that is not an acting address. Only used to find pages for the sweep, never to allow a click.
 */
export function isSafetyPlaceLink(element: AppElement, view: AppView): boolean {
  return SAFETY_PLACE.test(element.name) && opensPageOnSite(element, view)
}
