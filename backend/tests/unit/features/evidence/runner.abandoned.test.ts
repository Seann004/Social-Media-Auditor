import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppAction } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import { abandonRun, runEvidenceJob } from '../../../../src/features/evidence/runner.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { createAppRunKit, judged, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { PROJECT_ID, startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { on, openPath, signIn } from '../../../fixtures/checkWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { createRepoRunKit, REPO_URL } from '../../../fixtures/repoRunWorld.js'
import { answer, createWorld, DEFAULT_ITEMS, okPage, PROJECT, quoteFirstPassage, THREE_CATEGORIES } from '../../../fixtures/runnerWorld.js'

/** A run that another server ended, because this one was silent for too long, while this server still works on it. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

const ENDED = { status: 'failed', error: 'Ended elsewhere.', finishedAt: '2026-12-27T08:00:00.000Z' } as const
const FINISH: AppAction = { type: 'finish', observations: '', evidenceSteps: [] }

let logged: string[]
beforeEach(() => {
  logged = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Calls `then` each time `method` of `store` has done its work, before the job hears of it. */
function after<T extends object>(store: T, method: keyof T & string, then: () => void): void {
  const real = store[method] as (...args: unknown[]) => Promise<unknown>
  vi.spyOn(store as Record<string, never>, method as never).mockImplementation((async (...args: unknown[]) => {
    const result = await real(...args)
    then()
    return result
  }) as never)
}

describe('a run of public pages that was ended elsewhere', () => {
  /** Starts the job of a new run. `end` is what happens elsewhere, and what the keeper then does here. */
  async function start(options: (end: () => void) => Parameters<typeof createWorld>[0]) {
    const run: { id: string } = { id: '' }
    let ended: Promise<EvidenceRun> | null = null
    const world = await createWorld(
      options(() => {
        ended ??= world.repo.updateRun(run.id, ENDED)
        abandonRun(run.id)
      }),
    )
    run.id = (await world.repo.createRun({ projectId: PROJECT, startedBy: 'u1', scope: 'all' })).id
    await runEvidenceJob(run.id, world.deps)
    expect(ended).not.toBeNull()
    return { world, runId: run.id, ended: await (ended as unknown as Promise<EvidenceRun>) }
  }

  it('stops reading pages, stores no more of them, and ends without a word', async () => {
    const { world, runId, ended } = await start((end) => ({
      capture: async (opts) => {
        const stopped = new Promise((resolve) => opts.signal.addEventListener('abort', resolve))
        end()
        await stopped
        await opts.onPage(okPage()).catch(() => undefined)
      },
    }))
    expect(await world.repo.getRun(runId)).toEqual(ended)
    expect(await world.repo.listPages(runId)).toEqual([])
    expect(logged).toEqual([])
  })

  it('stores no answer that comes in afterwards, and asks for no other', async () => {
    const { world, runId, ended } = await start((end) => ({
      items: THREE_CATEGORIES,
      assess: (input) => {
        end()
        return quoteFirstPassage(input)
      },
    }))
    expect(await world.repo.getRun(runId)).toEqual(ended)
    expect(await world.suggestions(runId)).toEqual([])
    expect(world.calls.assess).toHaveLength(1)
    expect(logged).toEqual([])
  })

  it.each([
    ['a page and its text', 'addPage'],
    ['an answer and the decision that it matches', 'listDecisions'],
  ] as const)('stores nothing either when it is ended between %s', async (_what, method) => {
    const repo = createMemoryRepository()
    const { world, runId } = await start((end) => {
      after(repo, method, end)
      return { repo, items: DEFAULT_ITEMS, answers: DEFAULT_ITEMS.map((i) => answer(i.id, 'compliant')) }
    })
    const pages = await world.repo.listPages(runId)
    expect(pages).toHaveLength(1)
    if (method === 'addPage') expect(await world.repo.listPassagesOfPages(pages.map((p) => p.id))).toEqual([])
    expect(await world.repo.listDecisions(PROJECT)).toEqual([])
    expect(logged).toEqual([])
  })

  it('only that run: the next one of this server runs to its end', async () => {
    const { world } = await start((end) => ({ assess: (input, call) => (call === 1 ? end() : undefined, quoteFirstPassage(input)) }))
    expect((await world.run()).status).toBe('completed')
  })
})

describe('a check of the code that was ended elsewhere', () => {
  async function endedAfter(method: 'getRepoSource' | 'addPassages') {
    const kit = await createRepoRunKit()
    const run = await kit.repo.createRun({ projectId: PROJECT, startedBy: 'u1', scope: 'all', source: 'repo', checkedItemIds: ['i1', 'i2'] })
    let ended!: Promise<EvidenceRun>
    const end = () => {
      ended = kit.repo.updateRun(run.id, ENDED)
      abandonRun(run.id)
    }
    if (method === 'getRepoSource') after(kit.repoRepo, method, end)
    else after(kit.repo, method, end)
    await runEvidenceJob(run.id, kit.deps)
    expect(await kit.repo.getRun(run.id)).toEqual(await ended)
    expect([await kit.suggestions(run.id), logged]).toEqual([[], []])
    return { kit, runId: run.id }
  }

  it('keeps no copy of what it downloads', async () => {
    const { kit, runId } = await endedAfter('getRepoSource')
    expect(await kit.repoRepo.getSnapshot(runId)).toBeNull()
  })

  it('keeps no piece of code that it finds', async () => {
    const { kit, runId } = await endedAfter('addPassages')
    expect((await kit.repoRepo.getSnapshot(runId))?.repoUrl).toBe(REPO_URL)
    expect(await kit.repoRepo.listPieces(runId)).toEqual([])
  })
})

it('letting go of a run reaches the job it has now, also when an earlier job of it ends later', async () => {
  let id = ''
  let first: Promise<void> | null = null
  let second: Promise<void> | null = null
  let nextStarted!: () => void
  const next = new Promise<void>((resolve) => {
    nextStarted = resolve
  })
  const world = await createWorld({
    // One item, so one call by each job.
    items: DEFAULT_ITEMS.slice(0, 1),
    assess: async (input, call) => {
      if (call === 1) {
        // The run goes back to the queue, and its next job starts before this one has ended.
        await world.repo.updateRun(id, { status: 'queued' })
        second = runEvidenceJob(id, world.deps)
        await next
      } else {
        nextStarted()
        await first
        abandonRun(id)
      }
      return quoteFirstPassage(input)
    },
  })
  id = (await world.repo.createRun({ projectId: PROJECT, startedBy: 'u1', scope: 'all' })).id
  first = runEvidenceJob(id, world.deps)
  await first
  const ended = await world.repo.getRun(id)
  await second
  // The first job ended the run; the second was let go, so it neither changed that nor complained.
  expect(ended?.status).toBe('completed')
  expect(await world.repo.getRun(id)).toEqual(ended)
  expect(logged).toEqual([])
})

it('letting go of a run this server is not working on does nothing', () => {
  expect(() => abandonRun('no-such-run')).not.toThrow()
})

describe('a check inside the app that was ended elsewhere', () => {
  let world: AppWorld
  let kit: AppRunKit
  beforeEach(async () => {
    world = await startAppWorld()
    kit = await createAppRunKit(world)
  })
  afterEach(() => world.close())
  afterAll(() => closeBrowser())

  /** Runs a check of i1 and i3 that is ended elsewhere while it is on `itemId`, after `steps`. */
  async function endedAfter(steps: AppRunKit['scripts'][string], itemId = 'i1') {
    const run = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all', source: 'app', checkedItemIds: ['i1', 'i3'] })
    let ended!: Promise<EvidenceRun>
    kit.scripts[itemId] = [
      ...steps,
      () => {
        ended = kit.repo.updateRun(run.id, ENDED)
        abandonRun(run.id)
        return FINISH
      },
    ]
    await runEvidenceJob(run.id, kit.deps)
    return { runId: run.id, ended: await ended }
  }

  it('puts back the setting it changed, and writes nothing more about the run', async () => {
    const toggle = [...signIn('Teen 15'), openPath('/settings'), on('switch', 'Private account', 'toggle')]
    const { runId, ended } = await endedAfter(toggle)
    expect(world.social.state().privateAccount.teen15).toBe(true)
    expect((await kit.appRepo.listChanges(runId)).map((c) => [c.control, c.restored, c.restoreDetail])).toEqual([['Private account', true, 'Put back.']])
    expect(await kit.repo.getRun(runId)).toEqual(ended)
    expect(await kit.appRepo.listSteps(runId)).toHaveLength(toggle.length)
    expect(await kit.suggestions(runId)).toEqual([])
    expect([kit.judged.length, kit.prompts.some((p) => p.item.id === 'i3')]).toEqual([0, false])
    expect(logged).toEqual([])
  })

  it('keeps the answer stored before it was ended, and stores nothing after', async () => {
    kit.judge.current = (input) => ({ results: input.items.map((i) => judged(i.id, { suggestedResult: null })), missingItemIds: [], tokensUsed: 100 })
    kit.scripts.i1 = signIn('Teen 15')
    const { runId, ended } = await endedAfter([], 'i3')
    // i1 after its visit; i3 from the pages that visit saved, before it is looked for.
    expect(kit.judged.map((j) => j.items[0].id)).toEqual(['i1', 'i3'])
    expect((await kit.suggestions(runId)).map((s) => s.itemId)).toEqual(['i1'])
    expect(await kit.repo.getRun(runId)).toEqual(ended)
    expect(logged).toEqual([])
  })

  it('changes no stored answer when it is ended while one is judged again', async () => {
    const run = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all', source: 'app', checkedItemIds: ['i1', 'i3'] })
    kit.scripts.i1 = signIn('Teen 15')
    // Its page is new, so i1 is judged again with it once both items were looked for.
    kit.scripts.i3 = [...signIn('Teen 15'), openPath('/settings')]
    let ofFirst = 0
    kit.judge.current = (input) => {
      if (input.items[0]?.id === 'i1') ofFirst += 1
      if (ofFirst === 2) abandonRun(run.id)
      const [page] = input.passages.filter((p) => p.text.split(/\s+/).length >= 3)
      const better = { suggestedResult: 'yes' as const, quotes: page === undefined ? [] : [{ passageId: page.id, text: page.text }] }
      return { results: input.items.map((i) => judged(i.id, ofFirst === 2 ? better : { suggestedResult: null })), missingItemIds: [], tokensUsed: 100 }
    }
    await runEvidenceJob(run.id, kit.deps)
    expect(ofFirst).toBe(2)
    expect((await kit.suggestions(run.id)).map((s) => [s.itemId, s.suggestedResult])).toEqual([['i1', null], ['i3', null]])
    expect(logged).toEqual([])
  })

  it('records no step either when it is ended between a page and its step', async () => {
    const run = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all', source: 'app', checkedItemIds: ['i1'] })
    kit.scripts.i1 = signIn('Teen 15')
    after(kit.repo, 'addPassages', () => abandonRun(run.id))
    await runEvidenceJob(run.id, kit.deps)
    expect(await kit.repo.listPages(run.id)).toHaveLength(1)
    expect(await kit.appRepo.listSteps(run.id)).toEqual([])
    expect(logged).toEqual([])
  })

  it('still keeps the sign-in that the app renewed: the one kept before no longer works', async () => {
    kit.deps.app = { ...kit.deps.app!, autoSignIn: true }
    world.social.setMode({ renewSessions: true })
    let kept = 0
    after(kit.appRepo, 'setSavedSignIn', () => void (kept += 1))
    let keptBefore = 0
    await endedAfter([
      { type: 'switch_account', account: 'Teen 15' },
      () => {
        // Kept once by now, right after signing in. The app's start page renews it.
        keptBefore = kept
        return { type: 'open_link', url: '/start' }
      },
    ])
    expect(keptBefore).toBe(1)
    expect(kept).toBe(2)
  })
})
