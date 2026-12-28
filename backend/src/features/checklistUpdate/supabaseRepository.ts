import type { SupabaseClient } from '@supabase/supabase-js'
import { dbSafe } from '../evidence/dbText.js'
import { TrackingTablesMissingError, unwrap, type DbResult } from '../guidelineTracking/supabaseRepository.js'
import { TrackingError } from '../guidelineTracking/trackingError.js'
import { UpdateOpenError, type UpdateRepository, type UpdateRow } from './repository.js'

const TABLE = 'Checklist_Update'
const NOT_SET_UP = 'Checklist updates are not set up yet: run 019_found_pdfs_and_checklist_updates.sql (backend/supabase/migrations) in the Supabase SQL editor.'
const DUPLICATE = '23505'
const OPEN = ['running', 'review']
/** Supabase answers at most this many rows at a time, and an address holds only so many ids. */
const PAGE_SIZE = 1000
const IDS_AT_ONCE = 100

/** Without migration 019 there are no updates, and everything else goes on. */
function read<T>(op: string, result: DbResult<T>): T | null {
  try {
    return unwrap(op, result)
  } catch (err) {
    if (err instanceof TrackingTablesMissingError) return null
    throw err
  }
}

type Page<T> = (ids: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: DbResult<T>['error'] }>

async function readAllOf<T>(op: string, itemIds: readonly string[], page: Page<T>): Promise<T[]> {
  const rows: T[] = []
  for (let at = 0; at < itemIds.length; at += IDS_AT_ONCE) {
    const ids = itemIds.slice(at, at + IDS_AT_ONCE)
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await page(ids, from, from + PAGE_SIZE - 1)
      const got = unwrap<T[]>(op, { data: data as T[] | null, error }) ?? []
      rows.push(...got)
      if (got.length < PAGE_SIZE) break
    }
  }
  return rows
}

const countBy = (ids: readonly string[]) => ids.reduce((counts, id) => counts.set(id, (counts.get(id) ?? 0) + 1), new Map<string, number>())

export function createSupabaseUpdateRepository(db: SupabaseClient): UpdateRepository {
  const links = async (itemIds: readonly string[], side: 'itemIdA' | 'itemIdB') => {
    const rows = await readAllOf<Record<string, string>>('countLinks', itemIds, (ids, from, to) =>
      db.from('Item_Mapping').select(`mappingId, ${side}`).in(side, ids).eq('status', 'confirmed').order('mappingId').range(from, to))
    return rows.map((r) => r[side])
  }
  return {
    async insert(row) {
      const { error } = await db.from(TABLE).insert(dbSafe(row))
      if (error?.code === DUPLICATE) throw new UpdateOpenError()
      try {
        unwrap('insertUpdate', { data: null, error })
      } catch (err) {
        throw err instanceof TrackingTablesMissingError ? new TrackingError(503, NOT_SET_UP) : err
      }
    },
    async latest(guidelineId) {
      const result = await db.from(TABLE).select('*').eq('guidelineId', guidelineId).order('startedAt', { ascending: false }).limit(1).maybeSingle()
      return read<UpdateRow>('latestUpdate', result)
    },
    async patch(id, patch, whileStatus) {
      const changed = read<unknown[]>('patchUpdate', await db.from(TABLE).update(dbSafe(patch)).eq('id', id).eq('status', whileStatus).select('id'))
      return (changed ?? []).length > 0
    },
    async stopSilent(before, patch) {
      const changed = read<unknown[]>('stopSilent', await db.from(TABLE).update(dbSafe(patch)).eq('status', 'running').is('result', null).lt('beatAt', before).select('id'))
      return (changed ?? []).length
    },
    async isPdfInUse(versionId) {
      for (const side of ['fromVersionId', 'toVersionId']) {
        const rows = read<unknown[]>('isPdfInUse', await db.from(TABLE).select('id').eq(side, versionId).in('status', OPEN).limit(1))
        if ((rows ?? []).length > 0) return true
      }
      return false
    },
    async usageOf(itemIds) {
      const linked = countBy([...await links(itemIds, 'itemIdA'), ...await links(itemIds, 'itemIdB')])
      const copies = countBy((await readAllOf<{ originalItemId: string }>('countAudits', itemIds, (ids, from, to) =>
        db.from('Checklist_Item').select('itemId, originalItemId').in('originalItemId', ids).order('itemId').range(from, to))).map((r) => r.originalItemId))
      return new Map(itemIds.map((id) => [id, { links: linked.get(id) ?? 0, audits: copies.get(id) ?? 0 }]))
    },
  }
}
