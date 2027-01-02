/**
 * The fixed rule that turns what the AI found into one of the four results: yes (or partly), no, not applicable, or no answer
 * ("couldn't check"). The AI says what the pages show; whether that is enough is decided here, the same way every time.
 */
import type { AppMap, MapPage } from './appMap.js'
import type { AgentAccount } from './appTypes.js'
import type { ItemPlace, Need, PlaceGroup } from './itemPlaceTypes.js'
import type { SuggestedResult } from './types.js'

/** What the pages say of the answer "yes" to the item as it is written. */
export const FINDINGS = ['shown', 'partly_shown', 'opposite_shown', 'feature_absent', 'not_found', 'unclear'] as const
export type Finding = (typeof FINDINGS)[number]

/**
 * How far the pages show one part of what an item asks. "in_part": they show it holds only in some cases. "missing": they show
 * it isn't so. "not_seen": no saved page shows the place where it would be, so nobody knows.
 */
export const PART_SHOWN = ['yes', 'in_part', 'missing', 'not_seen'] as const

export interface ItemPart {
  /** The part, in a few words. */
  part: string
  shown: (typeof PART_SHOWN)[number]
}

/**
 * What the parts of an item come to: shown when every part is, and partly shown only when a part has a real gap. A part that was
 * never seen is a gap only once everything was opened where it would show (`isComplete`); until then the item has no answer.
 * Without parts the finding stands.
 */
export function findingOfParts(finding: Finding, parts: readonly ItemPart[], isQuoted: boolean, isComplete: boolean): Finding {
  const has = (...shown: ItemPart['shown'][]): boolean => parts.some((p) => shown.includes(p.shown))
  if (finding === 'unclear' ? !isQuoted || !has('yes') : finding !== 'shown' && finding !== 'partly_shown') return finding
  if (!has('in_part', 'missing', 'not_seen')) return finding === 'unclear' ? 'partly_shown' : finding
  if (!has('yes', 'in_part')) return 'unclear'
  return has('in_part', 'missing') || isComplete ? 'partly_shown' : 'unclear'
}

/** What keeps an item from being a full yes, part by part, or undefined when nothing does. */
export function partsNote(parts: readonly ItemPart[], isComplete: boolean): string | undefined {
  const named = (shown: ItemPart['shown'], label: string): string[] => {
    const names = parts.flatMap((p) => (p.shown === shown && p.part.trim() !== '' ? [p.part.trim().replace(/[.?]+$/, '')] : []))
    return names.length === 0 ? [] : [`${label}: ${names.join('; ')}.`]
  }
  const told = [
    ...named('missing', 'Missing'),
    ...named('in_part', 'Shown only in part'),
    ...named('not_seen', isComplete ? 'Not found, after everything there was opened' : 'Not checked'),
  ]
  return told.length === 0 ? undefined : told.join(' ')
}

/** What it means for the item when the app doesn't have what it is about: "Is live streaming off for teenagers?" is then a yes. */
export const ABSENCE_MEANS = ['yes', 'no', 'not_applicable'] as const
export type AbsenceMeans = (typeof ABSENCE_MEANS)[number]

export interface PlaceState {
  /** Whether what wasn't found there isn't there. */
  isComplete: boolean
  missing: readonly string[]
}

export interface DecisionInput {
  finding: Finding
  /** Whether a quote was found word for word on its page, or a picture shows it. */
  hasProof: boolean
  absenceMeans: AbsenceMeans
  place: PlaceState
  /** Whether only the platform's own statement can answer the item. */
  isPlatformWord: boolean
}

export type Basis = 'proof' | 'absence' | 'platform_word' | 'none'

export interface Decision {
  result: SuggestedResult | null
  basis: Basis
  /** Why there is no answer. Empty when there is one. */
  reason: string
}

/** With fewer help and policy pages than this, "no official page mentions it" would say little. */
export const OFFICIAL_PAGES_NEEDED = 3
const MAX_NAMED = 5

const NO_PROOF = 'The quote for this answer was not found on its page.'
const UNSURE = "The saved pages don't settle this."
const ONLY_WORD = "Only the platform's own statement could answer this, and none was found."

/** Screens that opening every settings section doesn't show. */
const OTHER_SCREENS: Partial<Record<Need, string>> = {
  signup: 'the sign-up screens',
  delete: 'the account deletion and data download screens',
  location: 'the location screens',
  signedout: 'the pages a signed-out visitor sees',
  content: "the account's own posts and messages",
  parent: "the parent's screens",
}
/** What the app and its public pages never show: finding nothing there says nothing. */
const OUTSIDE_APP: Partial<Record<PlaceGroup, string>> = {
  documents: "the company's own documents",
  code: "the app's code",
  device: 'a phone or another device',
  event: 'a case where it really happened',
}
/** The parts of an app that opening every settings section doesn't show. */
const OUTSIDE_SETTINGS: Readonly<Record<string, string>> = {
  signup: 'the sign-up screens',
  signedout: 'the pages a signed-out visitor sees',
  feed: 'the feed and the search',
  report: 'the reporting and blocking screens',
  help: 'the help inside the app',
  post: 'the screens for making a post',
  chat: 'the messages and groups',
  product: 'the product pages',
}
const FOR_MINORS: readonly Need[] = ['child', 'young']

const PROVEN: Partial<Record<Finding, SuggestedResult>> = { shown: 'yes', partly_shown: 'partially', opposite_shown: 'no' }

const open = (reason: string): Decision => ({ result: null, basis: 'none', reason })

export function decideResult({ finding, hasProof, absenceMeans, place, isPlatformWord }: DecisionInput): Decision {
  if (finding === 'unclear') return open(UNSURE)
  if (finding === 'not_found') {
    if (isPlatformWord) return open(ONLY_WORD)
    return place.isComplete ? { result: absenceMeans, basis: 'absence', reason: '' } : open(`It was not found, but not everything was opened: ${place.missing.join(', ')}.`)
  }
  if (!hasProof) return open(NO_PROOF)
  return { result: PROVEN[finding] ?? absenceMeans, basis: isPlatformWord ? 'platform_word' : 'proof', reason: '' }
}

export interface PlaceInput {
  map: AppMap
  /** Null: the item is not sorted yet, so nobody knows where it would show. */
  place: ItemPlace | null
  accounts: readonly Pick<AgentAccount, 'label' | 'ageGroup'>[]
  leftOut: readonly Pick<MapPage, 'title'>[]
  isStopped: boolean
}

function missingSettings({ map, place, accounts }: PlaceInput): string[] {
  if (place?.group === 'public') return []
  const isForMinors = place?.needs.some((n) => FOR_MINORS.includes(n)) === true
  const minors = new Set(accounts.filter((a) => a.ageGroup === 'under_18').map((a) => a.label))
  const isOpened = map.sweeps.some(({ account }) => !isForMinors || (account !== null && minors.has(account)))
  if (isOpened) return []
  return [isForMinors ? 'every settings section of an account under 18' : 'every settings section']
}

/** Where the item would show that opening the settings and reading the official pages leaves out. */
function elsewhere(place: ItemPlace | null): string[] {
  if (place === null) return ["the place where this shows, which isn't known yet"]
  const outside = OUTSIDE_APP[place.group] ?? OUTSIDE_SETTINGS[place.part ?? '']
  const isUnknown = place.part === null && place.group !== 'public'
  return [...(outside === undefined ? (isUnknown ? ["the place where this shows, which isn't known"] : []) : [outside]), ...place.needs.flatMap((n) => OTHER_SCREENS[n] ?? [])]
}

/** Whether everything was opened where the item would show. Only then does not finding it say that it isn't there. */
export function placeIsComplete(input: PlaceInput): PlaceState {
  const { map, place, leftOut, isStopped } = input
  const missing = [
    ...missingSettings(input),
    ...new Set(elsewhere(place)),
    ...(map.pages.filter((p) => p.kind !== 'screen').length < OFFICIAL_PAGES_NEEDED ? ["the platform's official pages"] : []),
    ...leftOut.slice(0, MAX_NAMED).map((p) => `the page "${p.title}"`),
    ...(leftOut.length > MAX_NAMED ? [`${leftOut.length - MAX_NAMED} more pages`] : []),
    ...(isStopped ? ['the rest of the app, as the check was stopped'] : []),
  ]
  return { isComplete: missing.length === 0, missing }
}
