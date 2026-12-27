import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { dbSafe } from '../evidence/dbText.js'
import type { LibraryItem } from './itemMatch.js'
import type { Meaning } from './meaning.js'
import type { ReviewRepository, Suggestion } from './reviewRepository.js'
import { unwrap } from './supabaseRepository.js'

const MEANINGS = 'Guideline_Change_Meaning'
const SUGGESTIONS = 'Checklist_Suggestion'
const ITEMS = 'Checklist_Item'
const GUIDELINES = 'Guideline'
const ITEM_FIELDS = 'itemId, itemDescription, category, severity, reference, itemName, helpText, answerOptions, verbatimClauseText'
/** Supabase answers at most this many rows at a time. */
const PAGE_SIZE = 1000
const INSERT_SIZE = 100

type Page<T> = { data: T[] | null; error: { message: string; code?: string } | null }

async function readAll<T>(op: string, page: (from: number, to: number) => PromiseLike<Page<T>>): Promise<T[]> {
  const all: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const rows = unwrap<T[]>(op, await page(from, from + PAGE_SIZE - 1)) ?? []
    all.push(...rows)
    if (rows.length < PAGE_SIZE) return all
  }
}

export function createSupabaseReviewRepository(db: SupabaseClient): ReviewRepository {
  /** The library's own checklist of a guideline. An audit's copy belongs to a project, and is left alone. */
  async function checklistOf(guidelineId: string): Promise<string | null> {
    const res = await db.from('Checklist').select('checklistId').eq('guidelineId', guidelineId).is('projectId', null).limit(1).maybeSingle()
    return unwrap<{ checklistId: string }>('checklistOf', res)?.checklistId ?? null
  }

  return {
    async listItems(guidelineId) {
      const checklistId = await checklistOf(guidelineId)
      if (checklistId === null) return []
      const rows = await readAll<Omit<LibraryItem, 'category' | 'severity'> & { category: string | null; severity: string | null }>(
        'listItems', (from, to) => db.from(ITEMS).select(ITEM_FIELDS).eq('checklistId', checklistId).order('itemId').range(from, to),
      )
      // Shown the same way as in the library when an imported item has none.
      return rows.map((row) => ({ ...row, category: row.category ?? 'General', severity: row.severity ?? 'major' }))
    },
    async addItem(guidelineId, item) {
      const known = await checklistOf(guidelineId)
      const checklistId = known ?? randomUUID()
      if (known === null) unwrap('addChecklist', await db.from('Checklist').insert({ checklistId, guidelineId, checklistSource: 'generator', timeCreated: new Date().toISOString() }))
      unwrap('addItem', await db.from(ITEMS).insert(dbSafe({ ...item, checklistId })))
    },
    async patchItem(_guidelineId, itemId, patch) {
      unwrap('patchItem', await db.from(ITEMS).update(dbSafe(patch)).eq('itemId', itemId))
    },
    async deleteItem(_guidelineId, itemId) {
      unwrap('deleteItem', await db.from(ITEMS).delete().eq('itemId', itemId))
    },
    async listCategories(guidelineId) {
      const res = await db.from(GUIDELINES).select('categories').eq('guidelineId', guidelineId).maybeSingle()
      return unwrap<{ categories: string[] | null }>('listCategories', res)?.categories ?? []
    },
    async saveCategories(guidelineId, categories) {
      unwrap('saveCategories', await db.from(GUIDELINES).update({ categories }).eq('guidelineId', guidelineId))
    },

    async listMeanings(guidelineId) {
      const rows = await readAll<{ changeKey: string } & Pick<Meaning, 'direction' | 'reason'>>(
        'listMeanings', (from, to) => db.from(MEANINGS).select('changeKey, direction, reason').eq('guidelineId', guidelineId).order('changeKey').range(from, to),
      )
      return new Map(rows.map(({ changeKey, direction, reason }) => [changeKey, { direction, reason, by: 'ai' as const }]))
    },
    async saveMeanings(guidelineId, meanings) {
      const rows = [...meanings].map(([changeKey, { direction, reason }]) => ({ guidelineId, changeKey, direction, reason }))
      unwrap('saveMeanings', await db.from(MEANINGS).upsert(dbSafe(rows), { onConflict: 'guidelineId,changeKey' }))
    },

    async listSuggestions(guidelineId) {
      return readAll<Suggestion>('listSuggestions', (from, to) => db.from(SUGGESTIONS).select('*').eq('guidelineId', guidelineId).order('createdAt', { ascending: false }).order('id').range(from, to))
    },
    async countPending() {
      const rows = await readAll<{ guidelineId: string }>('countPending', (from, to) => db.from(SUGGESTIONS).select('guidelineId').eq('status', 'pending').order('id').range(from, to))
      return rows.reduce((counts, { guidelineId }) => counts.set(guidelineId, (counts.get(guidelineId) ?? 0) + 1), new Map<string, number>())
    },
    async replacePending(versionId, suggestions) {
      const old = unwrap<{ id: string }[]>('listPending', await db.from(SUGGESTIONS).select('id').eq('versionId', versionId).eq('status', 'pending')) ?? []
      for (let from = 0; from < suggestions.length; from += INSERT_SIZE) {
        unwrap('addSuggestions', await db.from(SUGGESTIONS).insert(dbSafe(suggestions.slice(from, from + INSERT_SIZE))))
      }
      for (let from = 0; from < old.length; from += INSERT_SIZE) {
        unwrap('dropPending', await db.from(SUGGESTIONS).delete().in('id', old.slice(from, from + INSERT_SIZE).map((s) => s.id)).eq('status', 'pending'))
      }
    },
    async decide(id, decision) {
      const res = await db.from(SUGGESTIONS).update(dbSafe(decision)).eq('id', id).eq('status', 'pending').select('id')
      return (unwrap<unknown[]>('decide', res) ?? []).length > 0
    },
    async linkItem(id, itemId) {
      unwrap('linkItem', await db.from(SUGGESTIONS).update({ itemId }).eq('id', id))
    },
    async reopen(id) {
      unwrap('reopen', await db.from(SUGGESTIONS).update({ status: 'pending', decidedBy: null, decidedAt: null }).eq('id', id))
    },
  }
}
