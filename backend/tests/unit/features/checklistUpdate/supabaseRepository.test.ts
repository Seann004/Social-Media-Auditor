import { beforeEach, describe, expect, it } from 'vitest'
import { UpdateOpenError, type UpdateRow } from '../../../../src/features/checklistUpdate/repository.js'
import { createSupabaseUpdateRepository } from '../../../../src/features/checklistUpdate/supabaseRepository.js'
import { failNext, resetTables, supabase, tables } from '../../../helpers/fakeSupabase.js'

// A pretend database in memory. The real one is never opened by a test.
const TABLE = 'Checklist_Update'
const MISSING = { code: 'PGRST205', message: `Could not find the table 'public.${TABLE}' in the schema cache` }
const row = (id: string, over: Partial<UpdateRow> = {}): UpdateRow => ({
  id, guidelineId: 'g', kind: 'update', fromVersionId: 'p1', fromVersionNo: 1, fromLabel: null, toVersionId: 'p2', toVersionNo: 2, toLabel: null,
  status: 'running', reason: null, result: null, costUsd: null, startedBy: null, startedAt: '2026-12-28T10:00:00.000Z', beatAt: '2026-12-28T10:00:00.000Z', finishedAt: null, ...over,
})
const repo = createSupabaseUpdateRepository(supabase as unknown as Parameters<typeof createSupabaseUpdateRepository>[0])
beforeEach(() => resetTables())

describe('checklist updates in the database', () => {
  it('keeps an update, and changes it only while it has the status that was expected', async () => {
    await repo.insert(row('u'))
    expect(await repo.patch('u', { status: 'review' }, 'running')).toBe(true)
    expect(await repo.patch('u', { status: 'failed' }, 'running')).toBe(false)
    expect(await repo.latest('g')).toMatchObject({ id: 'u', status: 'review' })
    expect(await repo.latest('other')).toBeNull()
  })

  it('refuses a second open update of a guideline', async () => {
    failNext(TABLE, 'insert', { code: '23505', message: 'duplicate key value violates unique constraint' })
    await expect(repo.insert(row('u'))).rejects.toBeInstanceOf(UpdateOpenError)
  })

  it('stops only the updates that went silent', async () => {
    tables[TABLE] = [row('old'), row('new', { guidelineId: 'h', beatAt: '2026-12-28T10:05:00.000Z' }), row('done', { guidelineId: 'i', status: 'saved' })]
    expect(await repo.stopSilent('2026-12-28T10:03:00.000Z', { status: 'stopped' })).toBe(1)
    expect(tables[TABLE].map((r) => r.status)).toEqual(['stopped', 'running', 'saved'])
  })

  it('knows the PDFs of open updates, and counts the links and audits of questions', async () => {
    tables[TABLE] = [row('u', { status: 'review' }), row('v', { status: 'saved', guidelineId: 'h', toVersionId: 'p9' })]
    expect(await Promise.all(['p1', 'p2', 'p9'].map((id) => repo.isPdfInUse(id)))).toEqual([true, true, false])
    tables.Item_Mapping = [{ itemIdA: 'a', itemIdB: 'x', status: 'confirmed' }, { itemIdA: 'y', itemIdB: 'a', status: 'confirmed' }, { itemIdA: 'a', itemIdB: 'z', status: 'rejected' }]
    tables.Checklist_Item = [{ itemId: '1', originalItemId: 'a' }, { itemId: '2', originalItemId: 'b' }]
    expect(await repo.usageOf(['a', 'b'])).toEqual(new Map([['a', { links: 2, audits: 1 }], ['b', { links: 0, audits: 1 }]]))
  })

  it('has no update before migration 019, and says what to run when one is started', async () => {
    for (const _ of [1, 2, 3, 4, 5]) failNext(TABLE, 'any', MISSING)
    expect(await repo.latest('g')).toBeNull()
    expect(await repo.isPdfInUse('p1')).toBe(false)
    expect(await repo.stopSilent('2026-12-28T10:03:00.000Z', { status: 'stopped' })).toBe(0)
    await expect(repo.insert(row('u'))).rejects.toMatchObject({ status: 503, message: expect.stringContaining('019_') })
  })
})
