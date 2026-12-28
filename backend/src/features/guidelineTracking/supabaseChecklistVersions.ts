import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { dbSafe } from '../evidence/dbText.js'
import { DraftConflict, VersionConflict, type ChecklistVersion, type ChecklistVersionRepository, type VersionItem } from './checklistVersionRepository.js'
import { unwrap } from './supabaseRepository.js'

const VERSIONS = 'Checklist_Version'
const ITEMS = 'Checklist_Item'
const GUIDELINES = 'Guideline'
const ITEM_FIELDS = 'itemId, itemDescription, category, severity, reference, itemName, helpText, answerOptions, verbatimClauseText, itemCode, rowType, evidenceSource'
const PAGE_SIZE = 1000
const WRITE_SIZE = 100
/** Postgres: a unique index refused the row. */
const UNIQUE_VIOLATION = '23505'

type Row = Omit<VersionItem, 'category' | 'severity'> & { category: string | null; severity: string | null }

const chunks = <T>(list: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(list.length / WRITE_SIZE) }, (_, i) => list.slice(i * WRITE_SIZE, (i + 1) * WRITE_SIZE))

/** Checklist versions in Checklist_Version, and the library's own checklist in Checklist and Checklist_Item. */
export function createSupabaseChecklistVersions(db: SupabaseClient): ChecklistVersionRepository {
  /** The library's own checklist of a guideline. A project's copy is never read or written here. */
  async function checklistOf(guidelineId: string): Promise<string | null> {
    const res = await db.from('Checklist').select('checklistId').eq('guidelineId', guidelineId).is('projectId', null).limit(1).maybeSingle()
    return unwrap<{ checklistId: string }>('checklistOf', res)?.checklistId ?? null
  }

  async function liveRows(checklistId: string): Promise<Row[]> {
    const all: Row[] = []
    for (let from = 0; ; from += PAGE_SIZE) {
      const res = await db.from(ITEMS).select(ITEM_FIELDS).eq('checklistId', checklistId).order('itemId').range(from, from + PAGE_SIZE - 1)
      const rows = unwrap<Row[]>('liveItems', res) ?? []
      all.push(...rows)
      if (rows.length < PAGE_SIZE) return all
    }
  }

  return {
    async listSaved(guidelineId) {
      const res = await db.from(VERSIONS).select('*').eq('guidelineId', guidelineId).not('major', 'is', null)
        .order('major', { ascending: false }).order('minor', { ascending: false })
      return unwrap<ChecklistVersion[]>('listSaved', res) ?? []
    },
    async getSaved(guidelineId, id) {
      const res = await db.from(VERSIONS).select('*').eq('guidelineId', guidelineId).eq('id', id).not('major', 'is', null).maybeSingle()
      return unwrap<ChecklistVersion>('getSaved', res)
    },
    async getDraft(guidelineId) {
      const res = await db.from(VERSIONS).select('*').eq('guidelineId', guidelineId).is('major', null).maybeSingle()
      return unwrap<ChecklistVersion>('getDraft', res)
    },
    async putDraft(draft, expected) {
      const row = dbSafe({ ...draft, major: null, minor: null })
      if (expected === null) {
        // One draft per guideline: the database refuses a second one.
        const { error } = await db.from(VERSIONS).insert(row)
        if (error?.code === UNIQUE_VIOLATION) throw new DraftConflict()
        unwrap('addDraft', { data: null, error })
        return
      }
      const res = await db.from(VERSIONS).update(row).eq('id', draft.id).is('major', null).eq('updatedAt', expected).select('id')
      if ((unwrap<{ id: string }[]>('putDraft', res) ?? []).length === 0) throw new DraftConflict()
    },
    async deleteDraft(guidelineId, expected) {
      const own = db.from(VERSIONS).delete().eq('guidelineId', guidelineId).is('major', null)
      const res = await (expected === undefined ? own : own.eq('updatedAt', expected)).select('id')
      return (unwrap<{ id: string }[]>('deleteDraft', res) ?? []).length > 0
    },
    async setBasedOn(id, { id: basedOnVersionId, versionNo: basedOnVersionNo, label: basedOnLabel }) {
      unwrap('setBasedOn', await db.from(VERSIONS).update({ basedOnVersionId, basedOnVersionNo, basedOnLabel }).eq('id', id))
    },
    async insertSaved(version) {
      const { error } = await db.from(VERSIONS).insert(dbSafe(version))
      if (error?.code === UNIQUE_VIOLATION) throw new VersionConflict()
      unwrap('insertSaved', { data: null, error })
    },

    async liveItems(guidelineId) {
      const checklistId = await checklistOf(guidelineId)
      if (checklistId === null) return []
      // Shown the same way as in the library when an imported item has none.
      return (await liveRows(checklistId)).map((row) => ({ ...row, category: row.category ?? 'General', severity: row.severity ?? 'major' }))
    },
    async liveCategories(guidelineId) {
      const res = await db.from(GUIDELINES).select('categories').eq('guidelineId', guidelineId).maybeSingle()
      return unwrap<{ categories: string[] | null }>('liveCategories', res)?.categories ?? []
    },
    async applyLive(guidelineId, items, categories) {
      const known = await checklistOf(guidelineId)
      const checklistId = known ?? randomUUID()
      if (known === null) {
        unwrap('addChecklist', await db.from('Checklist').insert({ checklistId, guidelineId, checklistSource: 'generator', timeCreated: new Date().toISOString() }))
      }
      const keep = new Set(items.map((i) => i.itemId))
      const gone = (await liveRows(checklistId)).map((r) => r.itemId).filter((id) => !keep.has(id))
      for (const part of chunks(items)) {
        unwrap('applyLive', await db.from(ITEMS).upsert(dbSafe(part.map((i) => ({ ...i, checklistId }))), { onConflict: 'itemId' }))
      }
      for (const part of chunks(gone)) {
        unwrap('removeLive', await db.from(ITEMS).delete().eq('checklistId', checklistId).in('itemId', part))
      }
      unwrap('saveCategories', await db.from(GUIDELINES).update({ categories: [...categories] }).eq('guidelineId', guidelineId))
    },
    async guidelineVersionText(guidelineId) {
      const res = await db.from(GUIDELINES).select('version').eq('guidelineId', guidelineId).maybeSingle()
      return unwrap<{ version: string | null }>('guidelineVersionText', res)?.version ?? null
    },
    async setGuidelineVersion(guidelineId, text) {
      unwrap('setGuidelineVersion', await db.from(GUIDELINES).update({ version: text }).eq('guidelineId', guidelineId))
    },
    async userNames(userIds) {
      if (userIds.length === 0) return new Map()
      const rows = unwrap<{ userId: string; userName: string }[]>('userNames', await db.from('User').select('userId, userName').in('userId', [...userIds])) ?? []
      return new Map(rows.map((r) => [r.userId, r.userName]))
    },
  }
}
