import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FoundPdf } from '../../../../src/features/guidelineTracking/foundPdfRepository.js'
import { createSupabaseFoundPdfs } from '../../../../src/features/guidelineTracking/supabaseFoundPdfs.js'
import { cappedTable, newReads } from '../../../helpers/cappedTable.js'
import { failNext, resetTables, supabase, tables } from '../../../helpers/fakeSupabase.js'

// A pretend database in memory. The real one is never opened by a test.
const TABLE = 'Guideline_Found_Pdf'
const MISSING = { code: 'PGRST205', message: `Could not find the table 'public.${TABLE}' in the schema cache` }
const row = (id: string, over: Partial<FoundPdf> = {}): FoundPdf => ({
  id, guidelineId: 'g-1', url: `https://regulator.test/${id}.pdf`, label: id, share: null, backShare: null, flag: null, textHash: null,
  turnedDown: [], problem: null, tries: 0, status: 'waiting', foundAt: '2026-12-26T08:00:00.000Z', readAt: null, decidedAt: null, ...over,
})
const repo = createSupabaseFoundPdfs(supabase as unknown as Parameters<typeof createSupabaseFoundPdfs>[0])

beforeEach(() => {
  resetTables()
  vi.restoreAllMocks()
})

describe('the list of found PDFs in the database', () => {
  it('keeps rows, one per address, and leaves a listed one as it is', async () => {
    await repo.addFound([row('a'), row('b', { guidelineId: 'g-2' })])
    await repo.patchFound('a', { status: 'dismissed' })
    await repo.addFound([row('a')])
    expect(await repo.listFound('g-1')).toEqual([row('a', { status: 'dismissed' })])
    expect((await repo.listWaitingFound()).map((r) => r.id)).toEqual(['b'])
  })

  it('removes what nobody decided on, or everything, of one guideline', async () => {
    await repo.addFound([row('a'), row('b', { status: 'seen_before' }), row('c', { status: 'dismissed' }), row('d', { status: 'used' }), row('e', { guidelineId: 'g-2' })])
    await repo.removeFound('g-1', 'undecided')
    expect(tables[TABLE].map((r) => r.id)).toEqual(['c', 'd', 'e'])
    await repo.removeFound('g-1', 'all')
    expect(tables[TABLE].map((r) => r.id)).toEqual(['e'])
  })

  it('is empty before migration 019, and says what to run when something must be saved', async () => {
    for (const _ of [1, 2, 3, 4]) failNext(TABLE, 'any', MISSING)
    expect(await repo.listFound('g-1')).toEqual([])
    expect(await repo.listWaitingFound()).toEqual([])
    await repo.removeFound('g-1', 'all')
    await expect(repo.addFound([row('a')])).rejects.toMatchObject({ status: 503, message: expect.stringContaining('019_found_pdfs_and_checklist_updates.sql') })
  })

  it('reads more rows than one answer holds', async () => {
    const reads = newReads()
    const many = Array.from({ length: 1_200 }, (_, i) => ({ ...row(`r${i}`) }))
    const long = createSupabaseFoundPdfs({ from: () => cappedTable(many, reads) } as never)
    expect(await long.listFound('g-1')).toHaveLength(1_200)
    expect(await long.listWaitingFound()).toHaveLength(1_200)
  })

  it('passes on any other database error', async () => {
    failNext(TABLE)
    await expect(repo.listFound('g-1')).rejects.toThrow(/database unavailable/)
  })
})
