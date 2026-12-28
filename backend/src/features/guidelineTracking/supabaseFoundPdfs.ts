import type { SupabaseClient } from '@supabase/supabase-js'
import { dbSafe } from '../evidence/dbText.js'
import type { FoundPdf, FoundPdfRepository } from './foundPdfRepository.js'
import { TrackingTablesMissingError, unwrap, type DbResult } from './supabaseRepository.js'
import { TrackingError } from './trackingError.js'

const TABLE = 'Guideline_Found_Pdf'
/** Supabase answers at most this many rows at a time. */
const PAGE_SIZE = 1000
const NOT_SET_UP = 'The list of found PDFs is not set up yet: run 019_found_pdfs_and_checklist_updates.sql (backend/supabase/migrations) in the Supabase SQL editor.'

function write(op: string, result: DbResult<unknown>): void {
  try {
    unwrap(op, result)
  } catch (err) {
    throw err instanceof TrackingTablesMissingError ? new TrackingError(503, NOT_SET_UP) : err
  }
}

/** Without migration 019 there is no list to read, and the rest of guideline tracking goes on. */
function read(op: string, result: DbResult<FoundPdf[]>): FoundPdf[] {
  try {
    return unwrap(op, result) ?? []
  } catch (err) {
    if (err instanceof TrackingTablesMissingError) return []
    throw err
  }
}

async function readAll(op: string, page: (from: number, to: number) => PromiseLike<DbResult<FoundPdf[]>>): Promise<FoundPdf[]> {
  const all: FoundPdf[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const rows = read(op, await page(from, from + PAGE_SIZE - 1))
    all.push(...rows)
    if (rows.length < PAGE_SIZE) return all
  }
}

export function createSupabaseFoundPdfs(db: SupabaseClient): FoundPdfRepository {
  return {
    async listFound(guidelineId) {
      return readAll('listFound', (from, to) => db.from(TABLE).select('*').eq('guidelineId', guidelineId).order('foundAt').order('id').range(from, to))
    },
    async listWaitingFound() {
      return readAll('listWaitingFound', (from, to) => db.from(TABLE).select('*').eq('status', 'waiting').order('id').range(from, to))
    },
    async addFound(rows) {
      if (rows.length > 0) write('addFound', await db.from(TABLE).upsert(rows.map((row) => dbSafe(row)), { onConflict: 'guidelineId,url', ignoreDuplicates: true }))
    },
    async patchFound(id, patch) {
      write('patchFound', await db.from(TABLE).update(dbSafe(patch)).eq('id', id))
    },
    async removeFound(guidelineId, which) {
      const own = db.from(TABLE).delete().eq('guidelineId', guidelineId)
      read('removeFound', await (which === 'all' ? own : own.in('status', ['waiting', 'seen_before'])))
    },
  }
}
