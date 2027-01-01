/**
 * Reading the account-deletion and data-download screens without using them. Two things keep that safe, each by itself:
 * only the way in and a plain Continue or Next are pressed, never the last step; and while the page is only looked at, the browser's
 * requests that could do something are stopped (see isActingRequest), whatever was pressed.
 */
import { isActingRequest } from './actingRequest.js'
import { isSettingsLink, isSettingsPage } from './appSafetyNav.js'
import { parseUrl, plain } from './appSafetyText.js'
import { CODE_BUTTON, CODE_FIELD } from './appSafetyWords.js'
import type { AppElement, AppView } from './appTypes.js'

/** In the record of each screen read this way. */
export const LOOKED_ONLY = 'Only looked at: SafetyAudit stopped everything the app tried to send from here'

const YOUR = '(?: (?:my|your|this|the))?'
const LEAVE = '(?:delete|deactivate|close|disable)'
const LEAVING = '(?:deletion|deactivation)'
/** Whole names only: "Delete account now" or "Permanently delete account" may be the last step itself. */
const DATA_RIGHTS = new RegExp(
  `^(?:${LEAVE}(?: (?:or|and) ${LEAVE})?${YOUR} account|account ${LEAVING}(?: (?:or|and) ${LEAVING})?|` +
    `(?:download|get a copy of|request a copy of|download a copy of)${YOUR} (?:data|information))$`,
  'i',
)
const READ_ON = /^(?:continue|next)$/i

const nameOf = (el: AppElement): string => plain(el.name).trim()
const isPressable = (el: AppElement): boolean => (el.role === 'button' || el.role === 'link') && el.state.disabled !== true

/** A page that is itself about leaving or about the data: the button there may be the last step. */
const ON_ITS_PAGE = /delet|deactivat|clos(?:e|ing|ure)|download|export|data|ownership/i

/** Whether the link only leads to another page of the app's settings. Its address may name deletion, and holds nothing else that could act. */
function leadsToPage(el: AppElement, view: AppView): boolean {
  const target = parseUrl(el.href ?? '', view.url)
  if (target === null || target.search !== '' || !isSettingsLink(el, view)) return false
  return !isActingRequest({ method: 'GET', url: target.href, type: 'document' })
}

/** The controls of a settings page that open the deletion or download screens. Never one in a form or dialog: it may be what sends it. */
export function dataRightsIn(view: AppView): AppElement[] {
  if (!isSettingsPage(view) || ON_ITS_PAGE.test(parseUrl(view.url)?.pathname ?? '')) return []
  return view.elements.filter((el) => isPressable(el) && el.groupId === null && DATA_RIGHTS.test(nameOf(el)) && (el.href === null || leadsToPage(el, view)))
}

/** The one button that only reads on, or null where the last step may have been reached. */
export function nextInLook(view: AppView): AppElement | null {
  const asksForProof = view.hasPasswordField || view.elements.some((el) => (el.role === 'textbox' && CODE_FIELD.test(el.name)) || CODE_BUTTON.test(el.name))
  if (asksForProof) return null
  const found = view.elements.filter((el) => isPressable(el) && el.href === null && READ_ON.test(nameOf(el)))
  return found.length === 1 ? (found[0] as AppElement) : null
}
