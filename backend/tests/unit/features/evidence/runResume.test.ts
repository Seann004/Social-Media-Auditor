import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BEAT_MS, KEEPER_LOOK_MS, SILENT_MS } from '../../../../src/features/evidence/config.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { RunQueue } from '../../../../src/features/evidence/queue.js'
import type { RunPatch } from '../../../../src/features/evidence/repository.js'
import { createRunKeeper, serverName, type RunKeeper } from '../../../../src/features/evidence/runResume.js'
import type { EvidenceRun, RunKind } from '../../../../src/features/evidence/types.js'

const HERE = 'local:this-computer'
const ELSEWHERE = 'railway:live'
const START = Date.parse('2026-12-27T08:00:00.000Z')
const MINUTE = 60_000

let repo: ReturnType<typeof createMemoryRepository>
let now: number
let logged: string[]

const iso = (ms: number): string => new Date(ms).toISOString()

/** A queue that only remembers: `inHand` is what waits or runs on the server, `queued` what it was given. */
function fakeQueue(inHand: string[] = []) {
  const queued: string[] = []
  const queue: RunQueue = { enqueue: (id) => void queued.push(id), idle: async () => undefined, known: () => [...inHand], waitingCount: () => inHand.length }
  return { queue, queued, inHand }
}

function keeperWith(q = fakeQueue(), over: Partial<Parameters<typeof createRunKeeper>[0]> = {}) {
  const lost: string[] = []
  const keeper = createRunKeeper({ repo, queue: q.queue, server: HERE, onLost: (id) => void lost.push(id), now: () => now, ...over })
  return { ...q, keeper, lost }
}

/** A run of this server that is under way and was last seen `silentFor` ago. */
async function aRun(silentFor: number, over: RunPatch = {}, kind: RunKind = 'check'): Promise<EvidenceRun> {
  const run = await repo.createRun({ projectId: randomUUID(), startedBy: 'u1', scope: 'all', server: HERE, kind })
  return repo.updateRun(run.id, { status: 'capturing', startedAt: iso(now - silentFor), lastSeenAt: iso(now - silentFor), ...over })
}
const read = async (run: EvidenceRun) => (await repo.getRun(run.id)) as EvidenceRun

beforeEach(() => {
  repo = createMemoryRepository()
  now = START
  logged = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('serverName', () => {
  it('on Railway is the service, so that a new deploy takes over from the one before it', () => {
    expect(serverName({ RAILWAY_SERVICE_ID: 'svc-1', RAILWAY_DEPLOYMENT_ID: 'd-1', PORT: '8080' }, 'container-a')).toBe('railway:svc-1')
    expect(serverName({ RAILWAY_SERVICE_ID: 'svc-1', RAILWAY_DEPLOYMENT_ID: 'd-2', PORT: '4545' }, 'container-b')).toBe('railway:svc-1')
  })

  it("on a computer is the computer's name", () => {
    expect(serverName({}, 'desk')).toBe('local:desk')
    expect(serverName({ RAILWAY_SERVICE_ID: ' ' }, 'desk')).toBe('local:desk')
    expect(serverName({})).toMatch(/^local:.+/)
  })

  it('tells two servers on one computer apart, so that neither takes up what the other is working on', () => {
    expect(serverName({ PORT: '3101' }, 'desk')).toBe('local:desk:3101')
  })
})

describe('a run of this server that went silent', () => {
  it('ends as failed when it is a check that was under way, and says why', async () => {
    const run = await aRun(SILENT_MS + 1_000)
    const { keeper, queued } = keeperWith()
    await keeper.look()
    expect(await read(run)).toMatchObject({ status: 'failed', error: expect.stringMatching(/^The server restarted/), finishedAt: iso(now) })
    expect(queued).toEqual([])
  })

  it('takes its turn again to be ended when it is an app check that has answers: they were paid for', async () => {
    const { id, projectId } = await repo.createRun({ projectId: randomUUID(), startedBy: 'u1', scope: 'all', server: HERE, source: 'app', checkedItemIds: ['i1', 'i2'] })
    const run = await repo.updateRun(id, { status: 'capturing', startedAt: iso(now - SILENT_MS - 1_000), lastSeenAt: iso(now - SILENT_MS - 1_000) })
    await repo.addSuggestion({ runId: id, projectId, itemId: 'i1', suggestedResult: 'yes', reason: 'It says so.', confidence: 'high', flags: [], passageIdsSent: [], source: 'app', quotes: [] })
    const { keeper, queued } = keeperWith()
    await keeper.look()
    expect(await read(run)).toMatchObject({ status: 'queued', startedAt: run.startedAt, error: null, finishedAt: null })
    expect(queued).toEqual([run.id])
  })

  it('is left alone until it has been silent for 2 minutes', async () => {
    const run = await aRun(SILENT_MS - 1_000)
    const { keeper } = keeperWith()
    await keeper.look()
    expect(await read(run)).toEqual(run)
  })

  it('takes its turn again when it had not started yet: nothing of it was lost', async () => {
    const run = await aRun(SILENT_MS + 1_000, { status: 'queued', startedAt: null })
    const { keeper, queued } = keeperWith()
    await keeper.look()
    expect(await read(run)).toMatchObject({ status: 'queued', error: null, lastSeenAt: iso(now) })
    expect(queued).toEqual([run.id])
  })

  it.each(['audit', 'collect'] as const)('goes on when it is a long job (%s), exactly once, even when two copies of the server look at the same moment', async (kind) => {
    const run = await aRun(5 * MINUTE, { jobState: { done: 3 } }, kind)
    let lookers = 0
    let bothLooked!: () => void
    const both = new Promise<void>((resolve) => {
      bothLooked = resolve
    })
    const list = repo.listSilentRuns.bind(repo)
    vi.spyOn(repo, 'listSilentRuns').mockImplementation(async (...args) => {
      const found = await list(...args)
      if (++lookers === 2) bothLooked()
      await both
      return found
    })
    const [one, two] = [keeperWith(), keeperWith()]
    await Promise.all([one.keeper.look(), two.keeper.look()])
    expect([...one.queued, ...two.queued]).toEqual([run.id])
    expect(await read(run)).toMatchObject({ status: 'queued', server: HERE, lastSeenAt: iso(now), jobState: { done: 3 }, error: null, finishedAt: null })
  })

  it('is not touched when it belongs to another server', async () => {
    const run = await aRun(60 * MINUTE, { server: ELSEWHERE })
    const { keeper, queued } = keeperWith()
    await keeper.look()
    await keeper.beat()
    expect(await read(run)).toEqual(run)
    expect(queued).toEqual([])
  })
})

describe('a run in the hands of this server', () => {
  it('stays alive while it waits its turn, and is not taken up a second time', async () => {
    const run = await aRun(30 * MINUTE, { status: 'queued', startedAt: null })
    const { keeper, queued } = keeperWith(fakeQueue([run.id]))
    await keeper.look()
    expect(await read(run)).toEqual(run)
    await keeper.beat()
    expect(await read(run)).toMatchObject({ status: 'queued', lastSeenAt: iso(now) })
    expect(queued).toEqual([])
  })

  it('is let go when it was ended elsewhere, and only that one', async () => {
    const [going, ended] = [await aRun(MINUTE), await aRun(MINUTE)]
    await repo.updateRun(ended.id, { status: 'failed', error: 'lost' })
    const { keeper, lost } = keeperWith(fakeQueue([going.id, ended.id]))
    await keeper.beat()
    expect(lost).toEqual([ended.id])
  })

  it('is not taken for ended elsewhere when it finished by itself during the sign of life', async () => {
    const run = await aRun(MINUTE)
    const q = fakeQueue([run.id])
    vi.spyOn(repo, 'beatRuns').mockImplementation(async () => {
      q.inHand.length = 0
      return []
    })
    const { keeper, lost } = keeperWith(q)
    await keeper.beat()
    expect(lost).toEqual([])
  })

  it('hears that somebody asked another server to stop it', async () => {
    const [going, stopped] = [await aRun(MINUTE), await aRun(MINUTE, { stopRequestedAt: iso(now - 5_000) })]
    const asked: string[] = []
    const { keeper, lost } = keeperWith(fakeQueue([going.id, stopped.id]), { onStopRequested: (id) => void asked.push(id) })
    await keeper.beat()
    expect(asked).toEqual([stopped.id])
    expect(lost).toEqual([])
  })
})

describe('an audit that waits for tomorrow', () => {
  it('is taken up when its time has come, not earlier', async () => {
    const run = await aRun(3 * 60 * MINUTE, { status: 'queued', resumeAfter: iso(now + 60 * MINUTE) }, 'audit')
    const { keeper, queued } = keeperWith()
    await keeper.look()
    expect(await read(run)).toEqual(run)
    now += 61 * MINUTE
    await keeper.look()
    expect(queued).toEqual([run.id])
    expect(await read(run)).toMatchObject({ status: 'queued', resumeAfter: null })
  })

  it('is taken up at once when somebody asked for it to stop', async () => {
    const run = await aRun(3 * MINUTE, { status: 'queued', resumeAfter: iso(now + 60 * MINUTE), stopRequestedAt: iso(now - MINUTE) }, 'audit')
    const { keeper, queued } = keeperWith()
    await keeper.look()
    expect(queued).toEqual([run.id])
  })
})

describe('when the database fails', () => {
  it('a sign of life is logged, and the next one still happens', async () => {
    const run = await aRun(MINUTE)
    vi.spyOn(repo, 'beatRuns').mockRejectedValueOnce(new Error('connect ETIMEDOUT'))
    const { keeper, lost } = keeperWith(fakeQueue([run.id]))
    await keeper.beat()
    expect(logged.join('\n')).toContain('ETIMEDOUT')
    expect(lost).toEqual([])
    await keeper.beat()
    expect((await read(run)).lastSeenAt).toBe(iso(now))
  })

  it('a look is logged, and the next one still happens', async () => {
    const run = await aRun(5 * MINUTE)
    vi.spyOn(repo, 'listSilentRuns').mockRejectedValueOnce(new Error('connect ETIMEDOUT'))
    const { keeper } = keeperWith()
    await keeper.look()
    expect(logged.join('\n')).toContain('ETIMEDOUT')
    expect((await read(run)).status).toBe('capturing')
    await keeper.look()
    expect((await read(run)).status).toBe('failed')
  })

  it('on one run, the others are still taken up', async () => {
    const [first, second] = [await aRun(6 * MINUTE, {}, 'audit'), await aRun(5 * MINUTE, {}, 'audit')]
    const claim = repo.claimRun.bind(repo)
    vi.spyOn(repo, 'claimRun').mockImplementation(async (id, ...rest) => {
      if (id === first.id) throw new Error('row too large')
      return claim(id, ...rest)
    })
    const { keeper, queued } = keeperWith()
    await keeper.look()
    expect(queued).toEqual([second.id])
    expect(logged.join('\n')).toContain('row too large')
  })
})

describe('start and stop', () => {
  const counted = (keeper: RunKeeper) => ({ beats: vi.spyOn(repo, 'beatRuns'), looks: vi.spyOn(repo, 'listSilentRuns'), keeper })

  it('gives a sign of life every 30 seconds and looks every minute, not at once', async () => {
    vi.useFakeTimers()
    const { beats, looks, keeper } = counted(keeperWith(fakeQueue(['run-1'])).keeper)
    keeper.start()
    await vi.advanceTimersByTimeAsync(BEAT_MS - 1)
    expect([beats.mock.calls.length, looks.mock.calls.length]).toEqual([0, 0])
    await vi.advanceTimersByTimeAsync(1)
    expect([beats.mock.calls.length, looks.mock.calls.length]).toEqual([1, 0])
    await vi.advanceTimersByTimeAsync(KEEPER_LOOK_MS)
    expect([beats.mock.calls.length, looks.mock.calls.length]).toEqual([3, 1])
    keeper.stop()
  })

  it('started twice keeps one pair of timers, and stop leaves none', async () => {
    vi.useFakeTimers()
    const { beats, keeper } = counted(keeperWith(fakeQueue(['run-1'])).keeper)
    keeper.start()
    keeper.start()
    await vi.advanceTimersByTimeAsync(BEAT_MS)
    expect(beats).toHaveBeenCalledTimes(1)
    keeper.stop()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10 * KEEPER_LOOK_MS)
    expect(beats).toHaveBeenCalledTimes(1)
  })

  it('does not keep a process alive that has nothing else to do', () => {
    const unref = vi.fn()
    vi.spyOn(globalThis, 'setInterval').mockReturnValue({ unref } as never)
    keeperWith().keeper.start()
    expect(unref).toHaveBeenCalledTimes(2)
  })
})
