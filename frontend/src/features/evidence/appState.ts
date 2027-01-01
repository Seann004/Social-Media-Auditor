// Pure rules for the "check inside the app" panel. No store access, no mutation.
import { versionParts } from '../guidelines/versionParts'
import type { ChecklistItem, Severity } from '../../types'
import { categoryKey } from './state'
import type { AppSetupResponse, AppStepOutcome, ItemPlaceView, RunView, TestAccountView } from './types'

/** Mirrors APP_MAX_STEPS_PER_CHECK in backend/src/features/evidence/config.ts. */
export const APP_STEPS_PER_CHECK = 15
/** Mirrors the backend's per-run item limit. */
export const MAX_APP_ITEMS = 5
/** Shown above the picker of a repository run, which the free AI can do. An app check needs Claude. */
export const PICK_TIP = "About 3 items works best on Groq's free plan"

type Connected = Pick<TestAccountView, 'connection'>

/** Nothing is left to set up: an address, an account that was signed in once, and the server's key. */
export const isAppSetupComplete = (setup: AppSetupResponse): boolean =>
  setup.app !== null && setup.accounts.some((a) => a.connection === 'connected') && setup.secretKeyConfigured

/** The app signed out the accounts that were connected: only a person can sign them in again. */
export const needsReconnecting = ({ accounts }: Pick<AppSetupResponse, 'accounts'>): boolean =>
  accounts.some((a) => a.connection === 'needs_reconnect') && !accounts.some((a) => a.connection === 'connected')

/** Whether the run signs the test accounts in. Judging saved steps again doesn't. Mirrors the backend's appConnection.ts. */
export const usesAccounts = (run: RunView): boolean => run.source === 'app' && run.capturedInRunId === run.id

/** "2 accounts connected", or "1 account connected · 1 needs reconnecting". */
export function accountsLine(accounts: readonly Connected[]): string {
  if (accounts.length === 0) return '0 accounts connected'
  const connected = accounts.filter((a) => a.connection === 'connected').length
  const signedOut = accounts.filter((a) => a.connection === 'needs_reconnect').length
  const counts: [number, string][] = [
    [connected, 'connected'],
    [signedOut, signedOut === 1 ? 'needs reconnecting' : 'need reconnecting'],
    [accounts.length - connected - signedOut, 'not connected'],
  ]
  return counts
    .filter(([n]) => n > 0)
    .map(([n, words], i) => (i === 0 ? `${n} account${n === 1 ? '' : 's'} ${words}` : `${n} ${words}`))
    .join(' · ')
}

export const OUTCOME_LABEL: Record<AppStepOutcome, string> = {
  done: 'Done',
  refused: 'Refused',
  failed: 'Failed',
  blocked: 'Stopped',
}

export interface PickItem {
  id: string
  guidelineId: string
  category: string
  label: string
  /** The item code, such as "P-1", when the guideline has one. */
  code?: string
  /** Shown as a chip in the picker; left out when the value is not one the app knows. */
  severity?: Severity
}

export interface PickNote {
  canPick: boolean
  /** Nothing can ever check it, as against something that still has to be set up. */
  isLocked: boolean
  note: string | null
}

const listed = (things: readonly string[]): string => (things.length < 2 ? things.join('') : `${things.slice(0, -1).join(', ')} and ${things[things.length - 1]}`)

/** Whether an item can be picked for an app check, and what to say about it. One that is not sorted yet can. */
export function pickNote(place: ItemPlaceView | undefined): PickNote {
  if (place?.lock) return { canPick: false, isLocked: true, note: place.lock }
  if (place && place.missing.length > 0) return { canPick: false, isLocked: false, note: `Needs ${listed(place.missing)}` }
  return { canPick: true, isLocked: false, note: place?.group === 'word' ? "Only the platform's own word can answer this." : null }
}

const SEVERITIES: readonly Severity[] = ['critical', 'major', 'minor']
const isSeverity = (value: unknown): value is Severity => SEVERITIES.includes(value as Severity)

export function toPickItems(items: readonly ChecklistItem[]): PickItem[] {
  return items.map((item) => ({
    id: item.id,
    guidelineId: item.guidelineId,
    category: item.category,
    label: item.itemName ?? item.text,
    code: item.itemCode || undefined,
    severity: isSeverity(item.severity) ? item.severity : undefined,
  }))
}

export interface PickGroup {
  key: string
  guidelineId: string
  category: string
  items: PickItem[]
}

/** Items grouped by guideline and category, in the order they first appear. */
export function groupPickItems(items: readonly PickItem[]): PickGroup[] {
  const groups = new Map<string, PickGroup>()
  for (const item of items) {
    const key = categoryKey(item.guidelineId, item.category)
    const group = groups.get(key)
    if (group) groups.set(key, { ...group, items: [...group.items, item] })
    else groups.set(key, { key, guidelineId: item.guidelineId, category: item.category, items: [item] })
  }
  return [...groups.values()]
}

export interface PickSection {
  guidelineId: string
  /** How many items the guideline has in this list. */
  itemCount: number
  groups: PickGroup[]
}

/** The category groups gathered under their guideline, in the order each guideline first appears. */
export function groupPickItemsByGuideline(items: readonly PickItem[]): PickSection[] {
  const sections = new Map<string, PickSection>()
  for (const group of groupPickItems(items)) {
    const section = sections.get(group.guidelineId)
    if (section) {
      sections.set(group.guidelineId, { ...section, itemCount: section.itemCount + group.items.length, groups: [...section.groups, group] })
    } else {
      sections.set(group.guidelineId, { guidelineId: group.guidelineId, itemCount: group.items.length, groups: [group] })
    }
  }
  return [...sections.values()]
}

/** What the picker needs to name a guideline. */
export interface GuidelineLabel {
  id: string
  name: string
  shortName: string
  version: string
}

/** "Name · SHORT vX", leaving out what the guideline does not have. */
export function guidelineTitle(guideline: GuidelineLabel): string {
  const { number } = versionParts(guideline.version)
  const tag = [guideline.shortName, number ? `v${number}` : ''].filter(Boolean).join(' ')
  return tag ? `${guideline.name} · ${tag}` : guideline.name
}

export interface AppRunBlockerInput {
  hasApp: boolean
  accounts: readonly Connected[]
  picked: number
  /** Every item waits for a test account that is still to be set up. */
  allNeedAccounts?: boolean
  secretKeyConfigured: boolean
  locked: boolean
  running: boolean
}

/** The sentence saying why a run cannot start, or null when it can. The earliest applicable one wins. */
export function appRunBlocker(input: AppRunBlockerInput): string | null {
  if (input.locked) return 'This audit is locked, so no runs can start.'
  if (input.running) return 'A run is already in progress.'
  if (!input.secretKeyConfigured) return "Checking inside the app isn't set up on the server yet."
  if (!input.hasApp) return 'Ask the head auditor to save the app address.'
  if (input.accounts.length === 0) return 'Ask the head auditor to add a test account.'
  if (input.accounts.every((a) => a.connection === 'needs_reconnect')) return 'Ask the head auditor to reconnect a test account.'
  if (input.allNeedAccounts) return 'Ask the head auditor to set up the test accounts these items need.'
  if (input.picked === 0) return 'Pick at least one item.'
  if (input.picked > MAX_APP_ITEMS) return `Pick at most ${MAX_APP_ITEMS} items.`
  return null
}

/** The label of the item the run is checking now, or null when none or unknown. */
export function currentItemLabel(run: RunView, items: readonly PickItem[]): string | null {
  if (run.currentItemId === null) return null
  return items.find((item) => item.id === run.currentItemId)?.label ?? null
}
