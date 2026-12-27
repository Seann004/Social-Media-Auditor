import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APP_RUN_TIMEOUT_MS,
  RUN_TIMEOUT_MS,
  STALE_QUEUED_RUN_MS,
  STALE_RUN_MARGIN_MS,
} from '../../../../src/features/evidence/config.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { RunQueue } from '../../../../src/features/evidence/queue.js'
import type { NewRun, RunPatch } from '../../../../src/features/evidence/repository.js'
import { createProjectLock } from '../../../../src/features/evidence/routeSupport.js'
import { isStale, startRun, sweepStaleRuns, type RunStartDeps } from '../../../../src/features/evidence/runStart.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'

const HERE = 'railway:live'
const ELSEWHERE = 'local:a-computer'
const PROJECT = 'project-1'
const MINUTE = 60_000
const NOW = Date.now()
const LOST = 'This run was lost: the server stopped hearing from it. Start a new run.'

const ago = (minutes: number): string => new Date(NOW - minutes * MINUTE).toISOString()
const inMinutes = (minutes: number): string => ago(-minutes)

let repo: ReturnType<typeof createMemoryRepository>
let queued: string[]
let deps: RunStartDeps

beforeEach(async () => {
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
  await repo.saveSource(PROJECT, ['https://p.test/'], 'u1')
})

/** A run under way since `since` minutes ago, by default another server's that was seen just now. */
async function aRun(over: RunPatch & { createdAt?: string } = {}, input: Partial<NewRun> = {}): Promise<EvidenceRun> {
  const run = await repo.createRun({ projectId: PROJECT, startedBy: 'u1', scope: 'all', server: ELSEWHERE, ...input })
  return repo.updateRun(run.id, { status: 'capturing', startedAt: ago(60), lastSeenAt: ago(0), ...over })
}

describe('when a run counts as lost', () => {
  const lost = (run: EvidenceRun): boolean => isStale(run, NOW, HERE)

  it.each([
    [9, false],
    [11, true],
  ])("another server's, silent for %i minutes: %s", async (minutes, expected) => {
    expect(lost(await aRun({ lastSeenAt: ago(minutes) }))).toBe(expected)
  })

  it("this server's own never is, however long the server was off: its keeper takes it up", async () => {
    expect(lost(await aRun({ server: HERE, lastSeenAt: ago(11) }))).toBe(false)
    expect(lost(await aRun({ server: HERE, lastSeenAt: ago(3 * 24 * 60), startedAt: ago(3 * 24 * 60) }))).toBe(false)
  })

  it('one that waits for later gives no sign of life until then, and isn’t', async () => {
    const waiting = { status: 'queued', lastSeenAt: ago(20 * 60) } as const
    expect(lost(await aRun({ ...waiting, resumeAfter: inMinutes(4 * 60) }))).toBe(false)
    expect(lost(await aRun({ ...waiting, resumeAfter: ago(1) }))).toBe(false)
    expect(lost(await aRun({ ...waiting, resumeAfter: ago(11) }))).toBe(true)
  })

  it.each([
    ['a waiting run', { status: 'queued', startedAt: null }, {}, STALE_QUEUED_RUN_MS],
    ['a check of public pages', { status: 'capturing' }, {}, RUN_TIMEOUT_MS + STALE_RUN_MARGIN_MS],
    ['a check in the app', { status: 'assessing' }, { source: 'app' }, APP_RUN_TIMEOUT_MS + STALE_RUN_MARGIN_MS],
  ] as const)('one stored before servers said who they are goes by its age: %s', async (_what, patch, input, limitMs) => {
    const aged = (ms: number) => aRun({ ...patch, server: null, [patch.status === 'queued' ? 'createdAt' : 'startedAt']: new Date(NOW - ms).toISOString() }, input)
    expect(lost(await aged(limitMs - 5_000))).toBe(false)
    expect(lost(await aged(limitMs + 5_000))).toBe(true)
  })
})

describe('sweepStaleRuns', () => {
  it("ends another server's lost run, so that it no longer blocks the project", async () => {
    const run = await aRun({ lastSeenAt: ago(11) })
    expect(await sweepStaleRuns(deps, PROJECT)).toBeNull()
    expect(await repo.getRun(run.id)).toMatchObject({ status: 'failed', error: LOST, finishedAt: new Date(NOW).toISOString() })
  })

  it.each([
    ['a minute after the time an audit waited for', { status: 'queued', server: HERE, lastSeenAt: ago(20 * 60), resumeAfter: ago(1) }],
    ['just after this server was off for 11 minutes', { status: 'assessing', server: HERE, lastSeenAt: ago(11) }],
  ] as const)('opening the project %s ends nothing: the audit goes on', async (_when, patch) => {
    const run = await aRun(patch, { kind: 'audit' })
    expect(await sweepStaleRuns(deps, PROJECT)).toEqual(run)
    expect(await repo.getRun(run.id)).toEqual(run)
  })

  it('does not end a run whose server came back at that very moment', async () => {
    const run = await aRun({ lastSeenAt: ago(11) })
    const read = repo.activeRun.bind(repo)
    vi.spyOn(repo, 'activeRun').mockImplementationOnce(async (projectId) => {
      const seen = await read(projectId)
      await repo.beatRuns(ELSEWHERE, [run.id], ago(0))
      return seen
    })
    expect((await sweepStaleRuns(deps, PROJECT))?.id).toBe(run.id)
    expect((await repo.getRun(run.id))?.status).toBe('capturing')
  })

  it('hands over a lost audit, whose answers stay, instead of failing it', async () => {
    const audit = await aRun({ lastSeenAt: ago(11) }, { kind: 'audit' })
    const endLostAudit = vi.fn(async (run: EvidenceRun) => void (await repo.updateRun(run.id, { status: 'partial' })))
    expect(await sweepStaleRuns({ ...deps, endLostAudit }, PROJECT)).toBeNull()
    expect(endLostAudit).toHaveBeenCalledWith(audit)
    expect((await repo.getRun(audit.id))?.status).toBe('partial')
    const check = await aRun({ lastSeenAt: ago(11) })
    await sweepStaleRuns({ ...deps, endLostAudit }, PROJECT)
    expect(endLostAudit).toHaveBeenCalledTimes(1)
    expect((await repo.getRun(check.id))?.status).toBe('failed')
  })
})

describe('starting a run', () => {
  it('makes it a run of this server', async () => {
    const outcome = await startRun(deps, PROJECT, 'u1')
    expect(outcome).toMatchObject({ ok: true, run: { server: HERE, kind: 'check' } })
  })

  it("ends another server's run that has been silent for 11 minutes, and is refused at 9", async () => {
    const run = await aRun({ lastSeenAt: ago(9) })
    expect(await startRun(deps, PROJECT, 'u1')).toEqual({ ok: false, status: 409, error: 'A run is already in progress for this project.' })
    await repo.updateRun(run.id, { lastSeenAt: ago(11) })
    expect((await startRun(deps, PROJECT, 'u1')).ok).toBe(true)
    expect((await repo.getRun(run.id))?.status).toBe('failed')
  })
})
