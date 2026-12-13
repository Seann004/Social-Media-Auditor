/**
 * What a step line says about the page a step led to: a message the page started showing (a failed
 * sign-in), or an error page ("Not found"). The text comes from the view, which is already scrubbed of
 * the session's secrets; any fragment that still shows a hidden value is dropped whole.
 */
import { SECRET_PLACEHOLDER } from './appSecrets.js'
import { pathOf } from './appSteps.js'
import type { AppView } from './appTypes.js'
import { normaliseForMatch } from './quotes.js'

/** About how long a fragment of page text in a step line may be. */
export const NOTE_MAX_CHARS = 100
/** The most words a message may have: more is new content (a whole page at the same address), not a message. */
const MESSAGE_MAX_WORDS = 30
/** The most words of the old text a message may replace: more is new content, not a message. */
const MESSAGE_MAX_REPLACED_WORDS = 5
/** Typed texts shorter than this are too common to tell an echo by (a search for "a"). */
const ECHO_MIN_CHARS = 3
/** A page whose title, whole text or first sentence is one of these, and nothing else, is an error page. */
const ERROR_PAGE = /^(page not found|404 not found|404 page not found|not found|404|403 forbidden|forbidden|access denied)$/iu
/** Where a first sentence ends. */
const SENTENCE_END = /[.!:]\s/
/** What redactUrl and the session put in place of a hidden value: a fragment showing one is dropped. */
const HIDDEN_MARKS = [SECRET_PLACEHOLDER.toLowerCase(), 'redacted']
const HAS_LETTER = /\p{L}/u

const wordsOf = (text: string): string[] => text.split(/\s+/).filter((word) => word !== '')

function shorten(text: string): string {
  return text.length <= NOTE_MAX_CHARS ? text : `${text.slice(0, NOTE_MAX_CHARS).trimEnd()}…`
}

const showsHidden = (text: string): boolean => HIDDEN_MARKS.some((mark) => text.toLowerCase().includes(mark))

const comparable = (text: string): string => normaliseForMatch(text).toLowerCase()

/**
 * The words of `after` that are not in what it shares with `before` at its start and at its end. Null
 * when it is not a message being added:
 * - less than half of `before` was kept (the page was replaced);
 * - more than MESSAGE_MAX_REPLACED_WORDS words of `before` were replaced (new content);
 * - as many words were replaced as added (a clock, a counter, "Online" to "Away").
 */
function insertedWords(before: string[], after: string[]): string[] | null {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let end = 0
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1
  if ((start + end) * 2 < before.length) return null
  const replaced = before.length - start - end
  const added = after.slice(start, after.length - end)
  if (replaced > MESSAGE_MAX_REPLACED_WORDS || (replaced > 0 && replaced === added.length)) return null
  return added
}

/** Whether `shown` holds `typed` as whole words. */
function echoes(shown: string, typed: string): boolean {
  const words = comparable(typed.trim()).split(/\s+/).join(' ')
  if (words.length < ECHO_MIN_CHARS) return false
  const padded = ` ${comparable(shown).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
  return padded.includes(` ${words.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `)
}

/**
 * The text the new view gained: the words between what it shares with the old view at its start and
 * at its end (the page text is one normalised string, so blocks are not lines). It is a message when
 * most of the old text stayed, and it has a letter and is short; anything else is new content. Text
 * that repeats any of `typed` (what the AI typed in this check) is the AI's own words, not the app's
 * message. Null when there is none, or when it shows a hidden value.
 */
export function newMessageOf(before: AppView, after: AppView, typed: readonly string[] = []): string | null {
  const words = insertedWords(wordsOf(before.text), wordsOf(after.text))
  if (words === null || words.length === 0 || words.length > MESSAGE_MAX_WORDS) return null
  const found = words.join(' ')
  if (!HAS_LETTER.test(found) || showsHidden(found)) return null
  if (typed.some((text) => echoes(found, text))) return null
  return shorten(found)
}

const bare = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(/[.!:]+$/, '')

/**
 * The error a page says it is ("Not found", "404", "Forbidden"...), as the page writes it: when its
 * title, its whole text or its first sentence is that phrase alone. Null for any other page, so a
 * film called "Forbidden Planet" or a shop called "404 Pizza" is not an error page.
 */
export function errorPageNote(after: AppView): string | null {
  const text = after.text.trim()
  const firstSentence = text.split(SENTENCE_END)[0] ?? ''
  for (const candidate of [after.title, text, firstSentence]) {
    const said = bare(candidate)
    if (ERROR_PAGE.test(said)) return said
  }
  return null
}

/** How many new named elements make a click count as having opened a menu or panel (a real "More" menu added 20). */
const MENU_MIN_ENTRIES = 3
const MENU_NAMED_ENTRIES = 8

/**
 * The names of the elements a click added to the same page, when there are enough of them to be a menu or panel: the address
 * stays the same, so without them the step would read "page unchanged" and the AI would take a working menu for a dead button.
 */
function openedEntriesOf(before: AppView, after: AppView): { text: string; words: ReadonlySet<string>; swapped: boolean } | null {
  const had = new Set(before.elements.map((el) => `${el.role}|${el.name}`))
  // A menu opens over a page that stays: when most of the page's own controls are gone, the page was replaced instead.
  // Except a dialog that covers the page: then only the dialog is read, so all that is new sits in one group.
  const kept = new Set(after.elements.map((el) => `${el.role}|${el.name}`))
  const named = [...had].filter((key) => !key.endsWith('|'))
  const added = after.elements.filter((el) => el.name.trim() !== '' && !had.has(`${el.role}|${el.name}`))
  const oneGroup = added.length > 0 && added[0]?.groupId != null && added.every((el) => el.groupId === added[0]?.groupId)
  // Most of the page's own controls gone at the same address: a tab or panel swap (or a page drawn anew), told apart from a menu.
  const swapped = !oneGroup && named.length >= MENU_MIN_ENTRIES && named.filter((key) => kept.has(key)).length * 2 < named.length
  const names =[...new Set(after.elements.filter((el) => el.name.trim() !== '' && !had.has(`${el.role}|${el.name}`)).map((el) => shorten(el.name)))]
  if (names.length < MENU_MIN_ENTRIES) return null
  const shown = names.slice(0, MENU_NAMED_ENTRIES).map((name) => `"${name}"`).join(', ')
  const text = names.length > MENU_NAMED_ENTRIES ? `${shown} (+${names.length - MENU_NAMED_ENTRIES} more)` : shown
  return { text, words: new Set(names.flatMap((name) => wordsOf(comparable(name)))), swapped }
}

const onlyEntryWords = (message: string, words: ReadonlySet<string>): boolean => wordsOf(comparable(message)).every((word) => words.has(word))

export interface PageDetailOptions {
  /** Every text the AI typed in this check: a fragment repeating one is left out. */
  typed?: readonly string[]
  /** The action's result said the page was still loading: what it shows may yet change. */
  stillLoading?: boolean
}

/**
 * The detail of a done step that changed no setting: `page unchanged`, with what the page now shows
 * when it gained a message, or `page <path> opened`, with the error it said when it is an error page.
 */
export function pageDetail(before: AppView | null, after: AppView | null, afterUrl: string, opts: PageDetailOptions = {}): string {
  if (before !== null && before.url === afterUrl) {
    const message = after === null || opts.stillLoading ? null : newMessageOf(before, after, opts.typed)
    const opened = after === null || opts.stillLoading ? null : openedEntriesOf(before, after)
    // A short menu's text reads as a message too: when the message holds only the entries' words, it is the menu.
    if (message !== null && (opened === null || !onlyEntryWords(message, opened.words))) return `page unchanged, now showing: "${message}"`
    if (opened === null) return 'page unchanged'
    return opened.swapped ? `page unchanged in address; it now shows: ${opened.text}` : `page unchanged; a menu or panel opened with: ${opened.text}`
  }
  const opened = `page ${pathOf(afterUrl)} opened`
  const error = after === null ? null : errorPageNote(after)
  if (error !== null) return `${opened}, but it said "${error}"`
  const screen = after === null || before === null ? '' : after.text.replace(/\s+/g, ' ').trim()
  if (screen !== '' && screen === before?.text.replace(/\s+/g, ' ').trim()) {
    return `${opened}, but it shows the same screen as the page before: the app put this screen in place of the page asked for: "${cutAt(screen, SAME_SCREEN_CHARS)}"`
  }
  return opened
}

/** How much of a screen shown in place of the page asked for goes in the step line. */
const SAME_SCREEN_CHARS = 160

function cutAt(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}
