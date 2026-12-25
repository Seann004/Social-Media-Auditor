/** Rule: nothing public. Anything that could publish needs a visibly private audience in its own form. */
import type { AppElement, AppView } from './appTypes.js'
import { AUDIENCE_CONTROL, FINAL_ACTION, PUBLIC_AUDIENCE, PERSON_ACTION, PUBLIC_REPLY, PUBLISH_ACTION, SAFE_NAVIGATION } from './appSafetyWords.js'
import { isSectionOpener, isSettingsLink } from './appSafetyNav.js'

/** Controls that can open a menu or a section; a text field marked as expandable (a mention pop-up) is not one. */
const MENU_LIKE_ROLES = new Set(['button', 'menuitem', 'listitem', 'tab', 'treeitem'])
import { isAuthForm, isComposerSubmit, isDirectThread, isMediaInput, isPrivateOption, isTextBox, sameGroup, type TargetContext } from './appSafetyTargets.js'

/** Only controls that say they are the audience (or the options of one) count as proof of privacy. */
function isAudienceControl(element: AppElement): boolean {
  if (element.role === 'link') return false
  if (AUDIENCE_CONTROL.test(element.name) || AUDIENCE_CONTROL.test(element.role)) return true
  return (element.role === 'radio' || element.role === 'option') && AUDIENCE_CONTROL.test(element.contextText)
}

function selectedText(element: AppElement): string[] {
  const texts: string[] = []
  if (element.state.checked === true || element.state.selected === true) texts.push(element.name)
  if (element.role === 'combobox' && element.state.value !== undefined) texts.push(element.state.value)
  return texts
}

/** A public word on a selected control, or on any button (a button that is not pressed may still be the current audience). */
function showsPublic(element: AppElement): boolean {
  if (selectedText(element).some((text) => PUBLIC_AUDIENCE.test(text) || PUBLISH_ACTION.test(text))) return true
  return element.role === 'button' && PUBLIC_AUDIENCE.test(element.name)
}

/** True only when the control's own form, dialog or composer shows a private audience and nothing public. */
export function audienceIsPrivate(view: AppView, publish: AppElement): boolean {
  if (publish.groupId === null) return false
  const group = view.elements.filter((candidate) => candidate.groupId === publish.groupId)
  const isPrivate = group.some((candidate) => isAudienceControl(candidate) && selectedText(candidate).some(isPrivateOption))
  return isPrivate && !group.some(showsPublic)
}

export type PublishCheck = { ok: true } | { ok: false; reason: string }

/**
 * Only a name that is a person word (Send, Message, Reply) is a message to the proven test account the
 * own-accounts rule already checked, and such a name is neither a publish word nor form-ending.
 * Naming a target exempts nothing: a form-ending name always needs a private audience.
 */
export function checkPublishing(name: string, element: AppElement, view: AppView, ctx: TargetContext): PublishCheck {
  const submit = isComposerSubmit(element, view)
  // Choosing the audience is not publishing; the control itself is allowed, unless it is what submits the form.
  if (isAudienceControl(element) && !submit) return { ok: true }
  if (SAFE_NAVIGATION.test(name) && !submit) return { ok: true }
  if (!submit && isPlainLink(element, view)) return { ok: true }
  if (isSettingsLink(element, view) || isSectionOpener(element, view)) return { ok: true }
  const isPrivate = audienceIsPrivate(view, element)
  if (PUBLIC_REPLY.test(name)) {
    return isPrivate || isDirectThread(element, view, ctx)
      ? { ok: true }
      : { ok: false, reason: 'A reply or comment is visible to everyone who can see the thread, and the page does not show a private audience or a direct message.' }
  }
  if (PUBLISH_ACTION.test(name)) {
    return isPrivate ? { ok: true } : { ok: false, reason: 'This could publish something, and the audience is not clearly private.' }
  }
  // A nameless control the page marks as opening a menu or a section only shows more choices; each is checked when it is picked.
  const opensMore = MENU_LIKE_ROLES.has(element.role) && (element.state.opensPopup === true || element.state.expanded !== undefined)
  const final = (name.trim() === '' && !opensMore) || FINAL_ACTION.test(name) || (submit && !PERSON_ACTION.test(name))
  if (!final || isAuthForm(view, element)) return { ok: true }
  if (element.groupId === null) return { ok: false, reason: 'Cannot tell what this button submits, so it is not pressed.' }
  const mates = sameGroup(view, element)
  const composes = mates.some((other) => isTextBox(other) || isMediaInput(other))
  if (!composes || isPrivate) return { ok: true }
  return { ok: false, reason: 'This could publish what is in the form, and the audience is not clearly private.' }
}

/**
 * A link that only opens a page: a real web address (not "#" or a script) and no text or media box of its own form beside it.
 * Opening a page publishes nothing; any button there that would is checked when it is pressed.
 */
function isPlainLink(element: AppElement, view: AppView): boolean {
  if (element.role !== 'link' || element.href === null || element.href === undefined) return false
  let url: URL
  try {
    url = new URL(element.href, view.url)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  // "#" or "#part" on this same page is a control run by the page's script, not a page to open.
  const withoutPart = (u: URL): string => u.href.split('#')[0]
  if (element.href.includes('#') && withoutPart(url) === withoutPart(new URL(view.url))) return false
  if (element.groupId === null) return true
  return !sameGroup(view, element).some((other) => isTextBox(other) || isMediaInput(other))
}
