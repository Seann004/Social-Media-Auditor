/**
 * The fixed rule that turns what the AI found into one of the four results: yes (or partly), no, not applicable, or no answer
 * ("couldn't check"). The AI says what the pages show; whether that is enough is decided here, the same way every time.
 */
import type { AppMap, MapPage } from './appMap.js'
import type { AgentAccount } from './appTypes.js'
import type { ItemPlace, Need } from './itemPlaceTypes.js'
import type { SuggestedResult } from './types.js'

/** What the pages say of the answer "yes" to the item as it is written. */
export const FINDINGS = ['shown', 'partly_shown', 'opposite_shown', 'feature_absent', 'not_found', 'unclear'] as const
export type Finding = (typeof FINDINGS)[number]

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
  /** Null: the item is not sorted yet, and is taken to show in the settings. */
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

/** Whether everything was opened where the item would show. Only then does not finding it say that it isn't there. */
export function placeIsComplete(input: PlaceInput): PlaceState {
  const { map, place, leftOut, isStopped } = input
  const missing = [
    ...missingSettings(input),
    ...(place?.needs ?? []).flatMap((n) => OTHER_SCREENS[n] ?? []),
    ...(map.pages.filter((p) => p.kind !== 'screen').length < OFFICIAL_PAGES_NEEDED ? ["the platform's official pages"] : []),
    ...leftOut.slice(0, MAX_NAMED).map((p) => `the page "${p.title}"`),
    ...(leftOut.length > MAX_NAMED ? [`${leftOut.length - MAX_NAMED} more pages`] : []),
    ...(isStopped ? ['the rest of the app, as the check was stopped'] : []),
  ]
  return { isComplete: missing.length === 0, missing }
}
