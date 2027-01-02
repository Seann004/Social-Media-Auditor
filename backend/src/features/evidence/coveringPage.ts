/**
 * A page that an app puts over everything for a moment, such as a reminder in the evening to take a break, with one button that
 * leads back. Behind it nothing can be seen or photographed until that button is pressed.
 */
import type { AppView } from './appTypes.js'

/** Such a page offers little else. A real page with a "Close" somewhere has much more on it. */
const MAX_CONTROLS = 5
const LEADS_BACK = /^(?:(?:return|go back|back)(?: for now| to (?:the )?\w+)?|not now|(?:maybe |remind me )?later|skip(?: for now)?|dismiss|close|keep (?:watching|using \w+|browsing|scrolling))$/i
const FILLED_IN = new Set(['textbox', 'searchbox', 'combobox', 'checkbox', 'switch', 'radio', 'listbox', 'spinbutton', 'slider'])

/** The ref of the one button that leads back to the app. Null when this is no such page: nothing is ever agreed to, to get past one. */
export function wayPast({ elements }: Pick<AppView, 'elements'>): string | null {
  if (elements.length > MAX_CONTROLS || elements.some((el) => FILLED_IN.has(el.role))) return null
  const ways = elements.filter((el) => el.role === 'button' && el.state.disabled !== true && LEADS_BACK.test(el.name.trim()))
  return ways.length === 1 ? (ways[0]?.ref ?? null) : null
}
