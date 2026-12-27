import { beforeEach, describe, expect, it } from 'vitest'
import { DraftConflict, type ChecklistVersion } from '../../../../src/features/guidelineTracking/checklistVersionRepository.js'
import { createSupabaseChecklistVersions } from '../../../../src/features/guidelineTracking/supabaseChecklistVersions.js'
import { failNext, resetTables, supabase, tables } from '../../../helpers/fakeSupabase.js'

// A pretend database in memory. The real one is never opened by a test.
const TABLE = 'Checklist_Version'
const T1 = '2026-12-28T10:00:00.000Z'
const T2 = '2026-12-28T10:00:01.000Z'
const draft = (updatedAt: string, over: Partial<ChecklistVersion> = {}): ChecklistVersion => ({
  id: 'd', guidelineId: 'g', major: null, minor: null, items: [], categories: [], basedOnVersionId: null, basedOnVersionNo: null, basedOnLabel: null,
  restoredFrom: null, createdBy: null, createdAt: T1, updatedAt, ...over,
})
const repo = createSupabaseChecklistVersions(supabase as unknown as Parameters<typeof createSupabaseChecklistVersions>[0])

beforeEach(() => resetTables())

describe('the draft in the database', () => {
  it('is replaced only when it is still the one that was read', async () => {
    await repo.putDraft(draft(T1), null)
    await repo.putDraft(draft(T2, { categories: ['A'] }), T1)
    await expect(repo.putDraft(draft(T2, { categories: ['B'] }), T1)).rejects.toBeInstanceOf(DraftConflict)
    expect(tables[TABLE]).toEqual([draft(T2, { categories: ['A'] })])
  })

  it('is made once: a second one at the same moment is refused', async () => {
    failNext(TABLE, 'insert', { code: '23505', message: 'duplicate key value violates unique constraint' })
    await expect(repo.putDraft(draft(T1), null)).rejects.toBeInstanceOf(DraftConflict)
  })

  it('is deleted only when it is still the one that was read, or always when nothing is given', async () => {
    await repo.putDraft(draft(T1), null)
    expect(await repo.deleteDraft('g', T2)).toBe(false)
    expect(await repo.deleteDraft('g', T1)).toBe(true)
    await repo.putDraft(draft(T1), null)
    expect(await repo.deleteDraft('g')).toBe(true)
    expect(tables[TABLE]).toEqual([])
  })

  it('leaves saved versions alone, and changes only which PDF one belongs to', async () => {
    tables[TABLE] = [draft(T1, { id: 's', major: 1, minor: 0 })]
    expect(await repo.deleteDraft('g')).toBe(false)
    await repo.setBasedOn('s', { id: 'p2', versionNo: 2, label: 'Edition 2.0' })
    expect(tables[TABLE]).toEqual([draft(T1, { id: 's', major: 1, minor: 0, basedOnVersionId: 'p2', basedOnVersionNo: 2, basedOnLabel: 'Edition 2.0' })])
  })
})
