import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activeCollect, activeRunsOf, collectAfterConnect, startCollect } from '../../../../src/features/evidence/autoAuditStart.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { RunQueue } from '../../../../src/features/evidence/queue.js'
import type { RunPatch } from '../../../../src/features/evidence/repository.js'
import { createProjectLock } from '../../../../src/features/evidence/routeSupport.js'
import type { RunStartDeps } from '../../../../src/features/evidence/runStart.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'

const HERE = 'railway:live'
const ELSEWHERE = 'local:a-computer'
const PROJECT = 'project-1'
const NOW = Date.now()
const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()

let repo: ReturnType<typeof createMemoryRepository>
let queued: string[]
let deps: RunStartDeps

beforeEach(() => {
  repo = createMemoryRepository()
  queued = []
  const queue: RunQueue = { enqueue: (id) => void queued.push(id), idle: async () => undefined, known: () => queued, waitingCount: () => queued.length }
  deps = {
    repo,
    audit: { getSubmissionStatus: async () => 'not_submitted', listChecklistItems: async () => [] },
    queue,
    acquire: createProjectLock(),
    server: HERE,
    now: () => NOW,
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** A saving of the app's screens by another server, last heard from `silentFor` minutes ago. */
async function aSaving(silentFor: number, over: RunPatch = {}): Promise<EvidenceRun> {
  const run = await repo.createRun({ projectId: PROJECT, startedBy: null, scope: 'all', source: 'app', kind: 'collect', server: ELSEWHERE })
  return repo.updateRun(run.id, { status: 'capturing', lastSeenAt: minutesAgo(silentFor), ...over })
}

describe("the saving of an app's screens that is going on", () => {
  it('is none when every one has ended', async () => {
    for (const status of ['completed', 'partial', 'failed'] as const) await aSaving(0, { status })
    expect(await activeCollect(deps, PROJECT)).toBeNull()
  })

  it.each(['queued', 'capturing'] as const)('is one that is %s, also behind a newer one that has ended', async (status) => {
    const going = await aSaving(9, { status })
    await aSaving(0, { status: 'failed' })
    expect((await activeCollect(deps, PROJECT))?.id).toBe(going.id)
  })

  it('is not one whose server has been silent for 11 minutes: that one is ended', async () => {
    const lost = await aSaving(11)
    expect(await activeCollect(deps, PROJECT)).toBeNull()
    expect(await repo.getRun(lost.id)).toMatchObject({ status: 'failed', error: "Saving the app's screens was cut off: its server stopped." })
  })

  it('is one whose server comes back at that very moment: it goes on with it', async () => {
    const back = await aSaving(11)
    const list = repo.listCollectRuns.bind(repo)
    vi.spyOn(repo, 'listCollectRuns').mockImplementation(async (...args) => {
      const seen = await list(...args)
      await repo.updateRun(back.id, { lastSeenAt: minutesAgo(0) })
      return seen
    })
    expect((await activeCollect(deps, PROJECT))?.id).toBe(back.id)
    expect((await repo.getRun(back.id))?.status).toBe('capturing')
  })

  it('goes on beside a check of the project, and both count', async () => {
    const saving = await aSaving(0)
    const check = await repo.createRun({ projectId: PROJECT, startedBy: 'u1', scope: 'all', source: 'app', server: HERE })
    expect((await activeRunsOf(deps, PROJECT)).map((run) => run.id).sort()).toEqual([saving.id, check.id].sort())
    expect(await activeRunsOf(deps, 'project-2')).toEqual([])
  })
})

describe("starting to save an app's screens", () => {
  it('happens once when two ask at the same moment', async () => {
    const started = await Promise.all([startCollect(deps, PROJECT, 'u1'), startCollect(deps, PROJECT, 'u2')])
    expect(started.filter((run) => run !== null)).toHaveLength(1)
    expect(await repo.listCollectRuns(PROJECT, 10)).toHaveLength(1)
    expect(queued).toHaveLength(1)
  })

  it('happens while a check is being started, and can be asked for again afterwards', async () => {
    deps.acquire(PROJECT)
    const first = await startCollect(deps, PROJECT, null)
    expect(first).toMatchObject({ kind: 'collect', startedBy: null })
    await repo.updateRun(first!.id, { status: 'completed' })
    expect(await startCollect(deps, PROJECT, null)).not.toBeNull()
  })

  it.each([
    ['that no longer exists', null],
    ['waiting for its review', 'pending_review'],
    ['that was approved', 'approved'],
  ] as const)('does not happen for a project %s', async (_what, status) => {
    expect(await startCollect({ ...deps, audit: { ...deps.audit, getSubmissionStatus: async () => status } }, PROJECT, 'u1')).toBeNull()
    expect(queued).toEqual([])
  })

  it("lets go of the project when it fails, and doesn't fail whoever connected the account", async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(repo, 'createRun').mockRejectedValueOnce(new Error('store down'))
    await collectAfterConnect(deps, PROJECT, 'u1')
    expect(log.mock.calls.flat().join(' ')).toContain('store down')
    await collectAfterConnect(deps, PROJECT, 'u1')
    expect(await repo.listCollectRuns(PROJECT, 10)).toMatchObject([{ startedBy: 'u1' }])
  })
})
