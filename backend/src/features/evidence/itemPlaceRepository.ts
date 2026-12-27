import type { SupabaseClient } from '@supabase/supabase-js'
import { SUPABASE_IDS_PER_READ } from './config.js'
import type { PlaceItem } from './itemPlace.js'
import type { ItemPlace } from './itemPlaceTypes.js'
import { readAllRows } from './supabaseRepository.js'

/** Where the sorting of the checklist items is kept, by the fingerprint of an item's text (migration 020). */
export interface ItemPlaceRepository {
  read(hashes: readonly string[]): Promise<Map<string, ItemPlace>>
  save(places: readonly ItemPlace[], model: string): Promise<void>
  /** The questions of a library guideline as they are stored now. */
  guidelineItems(guidelineId: string): Promise<PlaceItem[]>
  /** One question as it is stored now, or null. */
  item(itemId: string): Promise<PlaceItem | null>
}

/** For tests. The library is what it is given, by guideline id. */
export function createMemoryItemPlaces(library: Readonly<Record<string, readonly PlaceItem[]>> = {}): ItemPlaceRepository {
  const places = new Map<string, ItemPlace>()
  return {
    read: async (hashes) => new Map(hashes.flatMap((h) => (places.has(h) ? [[h, structuredClone(places.get(h) as ItemPlace)] as const] : []))),
    save: async (sorted) => sorted.forEach((p) => places.set(p.textHash, structuredClone(p))),
    guidelineItems: async (guidelineId) => [...(library[guidelineId] ?? [])],
    item: async (itemId) => Object.values(library).flat().find((i) => i.id === itemId) ?? null,
  }
}

const ITEM_COLUMNS = 'itemId,itemDescription,itemName,helpText'
interface ItemRow {
  itemId: string
  itemDescription: string | null
  itemName: string | null
  helpText: string | null
}
const toItem = (row: ItemRow): PlaceItem => ({ id: row.itemId, text: row.itemDescription ?? '', name: row.itemName, helpText: row.helpText })

export function createSupabaseItemPlaces(admin: SupabaseClient): ItemPlaceRepository {
  return {
    async read(hashes) {
      const wanted = [...new Set(hashes)]
      const groups = Array.from({ length: Math.ceil(wanted.length / SUPABASE_IDS_PER_READ) }, (_, i) => wanted.slice(i * SUPABASE_IDS_PER_READ, (i + 1) * SUPABASE_IDS_PER_READ))
      const rows = await Promise.all(
        groups.map(async (group) => {
          const { data, error } = await admin.from('Item_Place').select('textHash,place').in('textHash', group)
          if (error) throw new Error(`Could not read where the items can be checked: ${error.message}`)
          return (data ?? []) as { textHash: string; place: ItemPlace }[]
        }),
      )
      return new Map(rows.flat().map((r) => [r.textHash, r.place]))
    },
    async save(places, model) {
      if (places.length === 0) return
      const sortedAt = new Date().toISOString()
      const { error } = await admin.from('Item_Place').upsert(
        places.map((place) => ({ textHash: place.textHash, place, model, sortedAt })),
        { onConflict: 'textHash' },
      )
      if (error) throw new Error(`Could not save where the items can be checked: ${error.message}`)
    },
    async guidelineItems(guidelineId) {
      const { data, error } = await admin.from('Checklist').select('checklistId').eq('guidelineId', guidelineId).is('projectId', null)
      if (error) throw new Error(`Could not read the guideline's checklist: ${error.message}`)
      const ids = (data ?? []).map((c) => c.checklistId as string)
      if (ids.length === 0) return []
      const rows = await readAllRows('guidelineItems', (from, to) => admin.from('Checklist_Item').select(ITEM_COLUMNS).in('checklistId', ids).order('itemId').range(from, to))
      return (rows as unknown as ItemRow[]).map(toItem)
    },
    async item(itemId) {
      const { data, error } = await admin.from('Checklist_Item').select(ITEM_COLUMNS).eq('itemId', itemId).maybeSingle()
      if (error) throw new Error(`Could not read the checklist item: ${error.message}`)
      return data === null ? null : toItem(data as unknown as ItemRow)
    },
  }
}
