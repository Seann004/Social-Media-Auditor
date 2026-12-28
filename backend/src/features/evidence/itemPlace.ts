/**
 * Where each checklist item can be checked, sorted once by the AI and kept by the fingerprint of the item's text. So a
 * copy of an item has its place at once, and an item that was changed has none until it is sorted again.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { callAiJson, type AiJsonOptions, type AiJsonResult } from './aiCall.js'
import type { TestAccount } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { ITEM_PLACE_SYSTEM_PROMPT } from './itemPlacePrompt.js'
import type { ItemPlaceRepository } from './itemPlaceRepository.js'
import { MEASURES, NEEDS, PLACE_GROUPS, PLACE_PARTS, type ItemPlace, type Need, type PlaceGroup } from './itemPlaceTypes.js'
import { describeFailure } from './networkRetry.js'

/** What the sorting reads of a checklist item. */
export interface PlaceItem {
  id: string
  text: string
  name?: string | null
  helpText?: string | null
}

const ITEMS_PER_CALL = 40
const CALLS_PER_CHUNK = 2
const MAX_OUTPUT_TOKENS = 8_000
/** Long enough for the free AI's rate-limit waits. */
const CALL_TIMEOUT_MS = 120_000
const TEXT_CHARS = 600
const NAME_CHARS = 120
const NOTE_CHARS = 500
const WHY_CHARS = 160
const HASH_CHARS = 32

const tidy = (value: string | null | undefined): string => (value ?? '').replace(/\s+/g, ' ').trim()

/** The fingerprint of what the sorting reads: the text, the name and the note, whatever their spacing. */
export const placeHash = (item: Pick<PlaceItem, 'text' | 'name' | 'helpText'>): string =>
  createHash('sha256')
    .update(JSON.stringify([tidy(item.text), tidy(item.name), tidy(item.helpText)]))
    .digest('hex')
    .slice(0, HASH_CHARS)

const isNeed = (need: unknown): need is Need => (NEEDS as readonly unknown[]).includes(need)
const answerSchema = z.object({
  id: z.string(),
  group: z.enum(PLACE_GROUPS),
  part: z.unknown().transform((part) => (typeof part === 'string' && Object.hasOwn(PLACE_PARTS, part) ? part : null)),
  needs: z.array(z.unknown()).transform((needs) => [...new Set(needs.filter(isNeed))]),
  measure: z.enum(MEASURES),
  why: z.string().transform((why) => tidy(why).slice(0, WHY_CHARS)),
})
const envelopeSchema = z.object({ items: z.array(z.unknown()) })

export interface SortOptions {
  apiKey: string
  model: string
  /** For tests. Defaults to the real call. */
  call?: (opts: AiJsonOptions) => Promise<AiJsonResult>
}

function userPrompt(chunk: readonly PlaceItem[]): string {
  const items = chunk.map((item, i) => ({
    id: `i${i + 1}`,
    name: tidy(item.name).slice(0, NAME_CHARS) || undefined,
    text: tidy(item.text).slice(0, TEXT_CHARS),
    note: tidy(item.helpText).slice(0, NOTE_CHARS) || undefined,
  }))
  return `Sort each item in this JSON data block.\n${JSON.stringify({ items })}`
}

/** The places in a reply, by real item id: unknown ids, repeats and malformed entries are left out. */
function readPlaces(content: unknown, chunk: readonly PlaceItem[]): Map<string, ItemPlace> {
  const places = new Map<string, ItemPlace>()
  const envelope = envelopeSchema.safeParse(content)
  for (const entry of envelope.success ? envelope.data.items : []) {
    const parsed = answerSchema.safeParse(entry)
    if (!parsed.success) continue
    const { id, ...place } = parsed.data
    const index = /^i(\d+)$/.exec(id)?.[1]
    const item = index === undefined ? undefined : chunk[Number(index) - 1]
    if (item !== undefined && !places.has(item.id)) places.set(item.id, { ...place, textHash: placeHash(item) })
  }
  return places
}

/**
 * The place of each item, by its id. At most 40 items to a call, and one more call for those a reply left out. Never
 * throws: a call that fails ends the sorting, and items without a readable place are missing from the answer.
 */
export async function sortItems(items: readonly PlaceItem[], opts: SortOptions): Promise<Map<string, ItemPlace>> {
  const call = opts.call ?? callAiJson
  const sorted = new Map<string, ItemPlace>()
  try {
    for (let from = 0; from < items.length; from += ITEMS_PER_CALL) {
      let open = items.slice(from, from + ITEMS_PER_CALL)
      for (let attempt = 0; attempt < CALLS_PER_CHUNK && open.length > 0; attempt += 1) {
        const reply = await call({
          apiKey: opts.apiKey,
          model: opts.model,
          system: ITEM_PLACE_SYSTEM_PROMPT,
          user: userPrompt(open),
          maxTokens: MAX_OUTPUT_TOKENS,
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        })
        for (const [id, place] of readPlaces(reply.content, open)) sorted.set(id, place)
        open = open.filter((item) => !sorted.has(item.id))
      }
      if (open.length > 0) console.error(`[evidence] Item places: ${open.length} items got no readable place; they stay unsorted.`)
    }
  } catch (err) {
    console.error(`[evidence] Item places: the AI call failed (${describeFailure(err)}); ${items.length - sorted.size} items stay unsorted.`)
  }
  return sorted
}

export interface ItemPlaces {
  /** Sorts and stores the items that have no place yet. Never throws: a failure is logged and the items stay unsorted. */
  sortMissing(items: readonly PlaceItem[]): Promise<void>
}

export function createItemPlaces(opts: SortOptions & { repo: ItemPlaceRepository }): ItemPlaces {
  // One after another: a second save of the same guideline then finds what the first one sorted.
  let last: Promise<void> = Promise.resolve()

  async function sort(items: readonly PlaceItem[]): Promise<void> {
    try {
      const byHash = new Map(items.map((item) => [placeHash(item), item]))
      const known = await opts.repo.read([...byHash.keys()])
      const missing = [...byHash].flatMap(([hash, item]) => (known.has(hash) ? [] : [item]))
      const sorted = await sortItems(missing, opts)
      if (sorted.size > 0) await opts.repo.save([...sorted.values()], opts.model)
    } catch (err) {
      console.error(`[evidence] Item places: ${describeFailure(err)}; the items stay unsorted.`)
    }
  }

  return {
    sortMissing(items) {
      if (opts.apiKey === '' || items.length === 0) return Promise.resolve()
      last = last.then(() => sort(items))
      return last
    },
  }
}

/** The audit data with each item's place added. A store that can't be read leaves the items unsorted, and is logged. */
export function withPlaces<A extends { listChecklistItems(projectId: string): Promise<AssessItem[]> }>(audit: A, repo: Pick<ItemPlaceRepository, 'read'>): A {
  return {
    ...audit,
    async listChecklistItems(projectId: string) {
      const items = await audit.listChecklistItems(projectId)
      const hashes = items.map(placeHash)
      const places = await repo.read(hashes).catch((err: unknown) => {
        console.error(`[evidence] Item places: ${describeFailure(err)}; the items count as not sorted yet.`)
        return new Map<string, ItemPlace>()
      })
      return items.map((item, i) => ({ ...item, place: places.get(hashes[i]) ?? null }))
    },
  }
}

const LOCKS: Partial<Record<PlaceGroup, string>> = {
  documents: "Needs the company's own documents, which SafetyAudit can't see. Answer it by hand.",
  code: "Only the app's code or data traffic shows this. Use a code check, or answer it by hand.",
  device: 'Needs a phone, another device or an installed update. Answer it by hand.',
  event: "Needs something that has to happen first, such as a data breach notice. Answer it by hand.",
}

/** Why nothing SafetyAudit can do would check the item, or null when it can be chosen. */
export const lockReason = (place: ItemPlace | null | undefined): string | null => (place ? (LOCKS[place.group] ?? null) : null)

export type SetupAccount = Pick<TestAccount, 'label' | 'ageGroup' | 'age' | 'untouched' | 'connection'>
interface Role {
  need: Need
  name: string
  fits: (account: SetupAccount) => boolean
}
const YOUNG_BELOW = 13
const PARENT_LABEL = /\b(parent|guardian|mother|father|mum|mom|dad)/i
const ROLES: readonly Role[] = [
  { need: 'child', name: "a teenager's account", fits: (a) => a.ageGroup === 'under_18' },
  { need: 'young', name: `the account of a child under ${YOUNG_BELOW}`, fits: (a) => a.ageGroup === 'under_18' && a.age !== null && a.age < YOUNG_BELOW },
  { need: 'adult', name: "an adult's account", fits: (a) => a.ageGroup === 'adult' },
  { need: 'parent', name: "a parent's account", fits: (a) => a.ageGroup === 'adult' && PARENT_LABEL.test(a.label) },
]
const ANY: Role = { need: 'account', name: 'a test account', fits: () => true }

/** The accounts the item needs that aren't there or aren't connected, in words. Empty when it is ready, or not sorted yet. */
export function missingSetup(place: ItemPlace | null | undefined, accounts: readonly SetupAccount[]): string[] {
  // Public pages and the platform's own statements are read without an account, whatever else the sorting says.
  if (!place || place.group === 'public' || place.group === 'word') return []
  const needs = new Set(place.needs)
  const isFresh = needs.has('fresh')
  const lacking = (role: Role, isUntouched: boolean): string[] => {
    const fitting = accounts.filter((a) => role.fits(a) && (!isUntouched || a.untouched))
    if (fitting.some((a) => a.connection === 'connected')) return []
    const name = isUntouched ? `${role === ANY ? 'an account' : role.name} marked as untouched` : role.name
    return [fitting.length === 0 ? name : `${name} that is connected`]
  }
  const roles = ROLES.filter((r) => needs.has(r.need))
  // A default is a child's when the item names a child: another person's untouched account doesn't show it.
  const minors = roles.filter((r) => r.need === 'child' || r.need === 'young')
  const connected = accounts.filter((a) => a.connection === 'connected').length
  return [
    ...roles.flatMap((r) => lacking(r, isFresh && minors.includes(r))),
    ...(isFresh && minors.length === 0 ? lacking(ANY, true) : []),
    ...(needs.has('account') && roles.length === 0 && !isFresh ? lacking(ANY, false) : []),
    ...(needs.has('second') && connected < 2 ? [accounts.length < 2 ? 'a second account' : 'a second account that is connected'] : []),
  ]
}
