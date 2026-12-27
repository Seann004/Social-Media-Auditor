import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { EvidenceRepository, NewRun, RunPatch } from '../../../../src/features/evidence/repository.js'
import { createSupabaseRepository } from '../../../../src/features/evidence/supabaseRepository.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { resetTables, supabase, tables } from '../../../helpers/fakeSupabase.js'

const HERE = 'local:this-computer'
const ELSEWHERE = 'railway:live'
const NOW = '2026-12-27T08:00:00.000Z'
/** Runs last seen before this count as silent. */
const SINCE = '2026-12-27T07:58:00.000Z'
const LONG_AGO = '2026-12-27T07:00:00.000Z'

const variants: [string, () => EvidenceRepository][] = [
  ['memory', () => createMemoryRepository()],
  ['supabase', () => createSupabaseRepository(supabase as unknown as SupabaseClient)],
]

describe.each(variants)('which server a run belongs to, and its signs of life (%s)', (_name, create) => {
  let repo: EvidenceRepository
  beforeEach(() => {
    resetTables()
    repo = create()
  })

  /** A run of this server, queued unless told otherwise: the stand-in for Supabase knows no column defaults. */
  async function aRun(patch: RunPatch & { createdAt?: string } = {}, input: Partial<NewRun> = {}): Promise<EvidenceRun> {
    const run = await repo.createRun({ projectId: randomUUID(), startedBy: null, scope: 'all', server: HERE, ...input })
    return repo.updateRun(run.id, { status: 'queued', lastSeenAt: LONG_AGO, ...patch })
  }
  const silent = async () => (await repo.listSilentRuns(HERE, SINCE, NOW)).map((r) => r.id)

  it('a new run is a check, belongs to the server that made it, and was just seen', async () => {
    const before = Date.now()
    const run = await repo.createRun({ projectId: randomUUID(), startedBy: null, scope: 'all', server: HERE })
    expect(run).toMatchObject({ kind: 'check', server: HERE, resumeAfter: null, stopRequestedAt: null, stopRequestedBy: null, jobState: null })
    expect(Date.parse(run.lastSeenAt ?? '')).toBeGreaterThanOrEqual(before)
    const unnamed = await repo.createRun({ projectId: randomUUID(), startedBy: null, scope: 'all', kind: 'audit' })
    expect(unnamed).toMatchObject({ kind: 'audit', server: null })
  })

  it('what a long job needs to carry on reads back as it was written', async () => {
    const state = { resumeAfter: NOW, stopRequestedAt: SINCE, stopRequestedBy: randomUUID(), jobState: { visits: { i1: 2 }, waiting: ['i2'] } }
    const { id } = await aRun(state)
    expect(await repo.getRun(id)).toMatchObject(state)
  })

  describe('beatRuns', () => {
    it('marks the runs in hand and gives them back, with a stop somebody asked for', async () => {
      const going = await aRun({ status: 'capturing' })
      const stopped = await aRun({ status: 'assessing', stopRequestedAt: SINCE })
      const notInHand = await aRun({ status: 'capturing' })
      const alive = await repo.beatRuns(HERE, [going.id, stopped.id], NOW)
      expect(alive).toHaveLength(2)
      expect(alive).toEqual(expect.arrayContaining([{ id: going.id, stopRequestedAt: null }, { id: stopped.id, stopRequestedAt: SINCE }]))
      expect((await repo.getRun(going.id))?.lastSeenAt).toBe(NOW)
      expect((await repo.getRun(notInHand.id))?.lastSeenAt).toBe(LONG_AGO)
    })

    it.each([
      ['has ended', { status: 'failed' }],
      ['belongs to another server now', { status: 'capturing', server: ELSEWHERE }],
    ] as const)('leaves alone, and does not give back, a run that %s', async (_why, patch) => {
      const run = await aRun(patch)
      expect(await repo.beatRuns(HERE, [run.id], NOW)).toEqual([])
      expect((await repo.getRun(run.id))?.lastSeenAt).toBe(LONG_AGO)
    })

    it('gives nothing for no runs, or for one that is gone', async () => {
      expect(await repo.beatRuns(HERE, [], NOW)).toEqual([])
      expect(await repo.beatRuns(HERE, [randomUUID()], NOW)).toEqual([])
    })
  })

  describe('listSilentRuns', () => {
    it('gives the unfinished runs of the server that went silent, oldest first', async () => {
      const second = await aRun({ status: 'capturing', createdAt: '2026-12-27T06:00:00.000Z' })
      const first = await aRun({ status: 'queued', createdAt: '2026-12-27T05:00:00.000Z' })
      const third = await aRun({ status: 'assessing', createdAt: '2026-12-27T07:00:00.000Z' })
      await aRun({ status: 'completed' })
      await aRun({ status: 'capturing', server: ELSEWHERE })
      await aRun({ status: 'capturing', server: null })
      await aRun({ status: 'capturing', lastSeenAt: '2026-12-27T07:59:00.000Z' })
      expect(await silent()).toEqual([first.id, second.id, third.id])
    })

    it('leaves out one that waits for later, until that time has come', async () => {
      const tomorrow = await aRun({ resumeAfter: '2026-12-28T01:00:00.000Z' })
      const due = await aRun({ resumeAfter: NOW })
      expect(await silent()).toEqual([due.id])
      expect((await repo.listSilentRuns(HERE, SINCE, '2026-12-28T01:00:01.000Z')).map((r) => r.id)).toEqual(expect.arrayContaining([tomorrow.id, due.id]))
    })

    it('compares times, not texts: the database writes its own way', async () => {
      // 07:50 and 07:59 in UTC.
      const longSilent = await aRun({ status: 'capturing', lastSeenAt: '2026-12-27T15:50:00+08:00' })
      await aRun({ status: 'capturing', lastSeenAt: '2026-12-27T03:59:00-04:00' })
      expect(await silent()).toEqual([longSilent.id])
    })
  })

  describe('claimRun', () => {
    it('gives a run to the first who saw its last sign of life, and to nobody else', async () => {
      const { id } = await aRun({ status: 'capturing' })
      const other = await aRun({ status: 'capturing' })
      expect(await repo.claimRun(id, LONG_AGO, { status: 'queued', lastSeenAt: NOW })).toBe(true)
      expect(await repo.claimRun(id, LONG_AGO, { status: 'failed' })).toBe(false)
      expect(await repo.getRun(id)).toMatchObject({ status: 'queued', lastSeenAt: NOW })
      expect(await repo.getRun(other.id)).toMatchObject({ status: 'capturing', lastSeenAt: LONG_AGO })
    })

    it('also for a run that never gave one', async () => {
      const { id } = await aRun({ status: 'capturing', lastSeenAt: null })
      expect(await repo.claimRun(id, LONG_AGO, { status: 'failed' })).toBe(false)
      expect(await repo.claimRun(id, null, { status: 'failed' })).toBe(true)
      const seen = await aRun({ status: 'capturing' })
      expect(await repo.claimRun(seen.id, null, { status: 'failed' })).toBe(false)
    })

    it('never changes a run that has ended meanwhile, and is false for one that is gone', async () => {
      const { id } = await aRun({ status: 'completed' })
      expect(await repo.claimRun(id, LONG_AGO, { status: 'failed' })).toBe(false)
      expect((await repo.getRun(id))?.status).toBe('completed')
      expect(await repo.claimRun(randomUUID(), null, { status: 'failed' })).toBe(false)
    })
  })
})

describe('a run stored before servers said who they are', () => {
  it('is a check with no server, no sign of life and nothing to carry on', async () => {
    resetTables()
    const id = randomUUID()
    tables.Evidence_Run = [{ id, projectId: 'p', status: 'capturing', capturedInRunId: id }]
    const run = await createSupabaseRepository(supabase as unknown as SupabaseClient).getRun(id)
    expect(run).toMatchObject({ kind: 'check', server: null, lastSeenAt: null, resumeAfter: null, stopRequestedAt: null, stopRequestedBy: null, jobState: null })
  })
})
