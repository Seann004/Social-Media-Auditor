import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubmissionStatus } from '../../../../src/types/index.js'
import { startAppRun } from '../../../../src/features/evidence/appRunStart.js'
import { unfinishedAppItems } from '../../../../src/features/evidence/appRunPlan.js'
import type { SharedSetupDeps } from '../../../../src/features/evidence/appSharedSetup.js'
import type { ProjectInfo } from '../../../../src/features/evidence/auditData.js'
import { APP_PROMPT_VERSION, MAX_RUNS_PER_PROJECT_PER_DAY, PROMPT_VERSION } from '../../../../src/features/evidence/config.js'
import { lockReason } from '../../../../src/features/evidence/itemPlace.js'
import type { ItemPlace } from '../../../../src/features/evidence/itemPlaceTypes.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { RunQueue } from '../../../../src/features/evidence/queue.js'
import { createProjectLock } from '../../../../src/features/evidence/routeSupport.js'
import { startReassess, startRun, type RunStartDeps } from '../../../../src/features/evidence/runStart.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { item } from '../../../fixtures/runnerWorld.js'

const windows = vi.hoisted(() => ({ openOn: null as string | null }))
vi.mock('../../../../src/features/evidence/appSignInLive.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/features/evidence/appSignInLive.js')>()),
  isWindowInUse: async (projectId: string) => windows.openOn === projectId,
}))

const PROJECT = 'project-1'
/** A later project of the same head auditor on the same app. */
const NEW_PROJECT = 'project-2'
const info = (projectId: string): ProjectInfo => ({ projectId, title: 'An audit', platform: 'Example', headAuditorId: 'u1' })
const ITEMS = [
  item('i1', 'Privacy', 'Are teen accounts private by default?'),
  item('i2', 'Privacy', 'Can teens hide their activity status?'),
  item('i3', 'Messaging', 'Can an adult stranger message a teen account?'),
]

type Deps = RunStartDeps & SharedSetupDeps

let repo: ReturnType<typeof createMemoryRepository>
let appRepo: ReturnType<typeof createMemoryAppRepository>
let submission: SubmissionStatus | null
let checklist = ITEMS
let queued: string[]
let deps: Deps

beforeEach(async () => {
  windows.openOn = null
  repo = createMemoryRepository()
  appRepo = createMemoryAppRepository()
  submission = 'not_submitted'
  checklist = ITEMS
  queued = []
  const queue: RunQueue = { enqueue: (id) => void queued.push(id), idle: async () => undefined }
  deps = {
    repo,
    appRepo,
    audit: {
      getSubmissionStatus: async () => submission,
      listChecklistItems: async () => [...checklist],
      getProjectInfo: async (id) => info(id),
      listSiblingProjects: async () => [info(PROJECT), info(NEW_PROJECT)],
    },
    queue,
    acquire: createProjectLock(),
  }
  await appRepo.saveAppSource(PROJECT, { appUrl: 'https://app.test/login', loginDomains: [] }, 'u1')
  await addAccount()
})

async function addAccount(): Promise<void> {
  await appRepo.addTestAccount({
    id: 'acc-teen',
    projectId: PROJECT,
    label: 'Teen 15',
    ageGroup: 'under_18',
    age: 15,
    loginName: 'teen.login@example.test',
    handles: ['teen15'],
    passwordCiphertext: 'cipher',
    createdBy: null,
  })
}

/** A finished app run, as an earlier result. */
async function finishedAppRun(checked: string[], unchecked: string[]): Promise<EvidenceRun> {
  const run = await repo.createRun({
    projectId: PROJECT,
    startedBy: 'u1',
    scope: 'all',
    source: 'app',
    checkedItemIds: checked,
    promptVersion: APP_PROMPT_VERSION,
  })
  return repo.updateRun(run.id, { status: unchecked.length > 0 ? 'partial' : 'completed', uncheckedItemIds: unchecked, finishedAt: new Date().toISOString() })
}

async function addStepFor(runId: string, itemId: string): Promise<void> {
  await appRepo.addStep({
    runId,
    itemId,
    position: 1,
    accountId: 'acc-teen',
    accountLabel: 'Teen 15',
    action: { type: 'switch_account', account: 'Teen 15' },
    line: 'Step 1 · Teen 15 · switched account · page /login opened',
    outcome: 'done',
    refusalReason: null,
    pageId: null,
  })
}

async function addSuggestionFor(runId: string, itemId: string, source: 'app' | 'pages' = 'app'): Promise<void> {
  await repo.addSuggestion({
    runId,
    projectId: PROJECT,
    itemId,
    suggestedResult: 'yes',
    reason: 'r',
    confidence: 'high',
    flags: [],
    passageIdsSent: [],
    source,
    quotes: [],
  })
}

describe('startAppRun', () => {
  it('stores checkedItemIds in checklist order, with source app and the app prompt version, and queues the run', async () => {
    const outcome = await startAppRun(deps, PROJECT, 'u1', ['i3', 'i1', 'i3'])
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.run).toMatchObject({ source: 'app', checkedItemIds: ['i1', 'i3'], promptVersion: APP_PROMPT_VERSION, scope: 'all', startedBy: 'u1' })
    expect(outcome.run.capturedInRunId).toBe(outcome.run.id)
    expect(queued).toEqual([outcome.run.id])
  })

  it.each([
    ['no app address', 400, 'Ask the head auditor to save the app address.', ['i1']],
    ['no test account', 400, 'Ask the head auditor to add a test account.', ['i1']],
    ['no item picked', 400, 'Pick at least one checklist item to check in the app.', []],
    ['more than 5 items', 400, 'Pick at most 5 items for one app run.', Array.from({ length: 6 }, (_, i) => `x${i}`)],
    ['an item not on the checklist', 400, 'One of the picked items is not on this checklist.', ['i1', 'nope']],
    ['a locked audit', 409, 'The audit has been submitted, so its answers can no longer change.', ['i1']],
    ['a deleted project', 404, 'The project no longer exists.', ['i1']],
  ] as const)('refuses %s with %i and its exact sentence', async (name, status, error, picked) => {
    if (name === 'no app address') deps = { ...deps, appRepo: { ...appRepo, getAppSource: async () => null } }
    if (name === 'no test account') await appRepo.deleteTestAccount('acc-teen')
    if (name === 'a locked audit') submission = 'pending_review'
    if (name === 'a deleted project') submission = null
    expect(await startAppRun(deps, PROJECT, 'u1', [...picked])).toEqual({ ok: false, status, error })
    expect(queued).toEqual([])
  })

  it('starts with five items', async () => {
    checklist = Array.from({ length: 6 }, (_, i) => item(`n${i}`, 'Privacy', `Question ${i}?`))
    expect(await startAppRun(deps, PROJECT, 'u1', ['n0', 'n1', 'n2', 'n3', 'n4'])).toMatchObject({ ok: true })
  })

  describe('with items that are sorted by where they can be checked', () => {
    const placed = (over: Partial<ItemPlace>): ItemPlace => ({ group: 'look', part: null, needs: [], measure: 'none', why: '', textHash: '', ...over })
    const start = (place: ItemPlace | null) => {
      checklist = [{ ...ITEMS[0], place }, ITEMS[1]]
      return startAppRun(deps, PROJECT, 'u1', ['i1', 'i2'])
    }

    it.each(['documents', 'code', 'device', 'event'] as const)('refuses a locked item of the group "%s" with its reason', async (group) => {
      const outcome = await start(placed({ group }))
      expect(outcome).toEqual({ ok: false, status: 409, error: `"Are teen accounts private by default?" can't be checked: ${lockReason(placed({ group }))}` })
      expect(queued).toEqual([])
    })

    it('refuses an item whose accounts are not there, and names them', async () => {
      expect(await start(placed({ needs: ['child', 'adult'] }))).toEqual({
        ok: false,
        status: 409,
        error: `"Are teen accounts private by default?" can't be checked yet: it needs a teenager's account that is connected and an adult's account.`,
      })
    })

    it('starts once they are connected, and with an item that is not sorted yet', async () => {
      await appRepo.updateTestAccount('acc-teen', { connection: 'connected' })
      expect(await start(placed({ needs: ['child'] }))).toMatchObject({ ok: true })
    })

    it('starts with an item that is not sorted yet', async () => {
      expect(await start(null)).toMatchObject({ ok: true })
    })

    it('does not hold back a check of public pages', async () => {
      checklist = [{ ...ITEMS[0], place: placed({ group: 'documents' }) }]
      await repo.saveSource(PROJECT, ['https://example.com/'], 'u1')
      expect(await startRun(deps, PROJECT, 'u1')).toMatchObject({ ok: true })
    })
  })

  it('is refused on a server without a Claude key', async () => {
    expect(await startAppRun({ ...deps, hasClaude: false }, PROJECT, 'u1', ['i1'])).toEqual({ ok: false, status: 409, error: 'App checks need Claude. Add a Claude key first.' })
  })

  it('refuses while another run is in progress', async () => {
    const active = await repo.createRun({ projectId: PROJECT, startedBy: 'u1', scope: 'all' })
    await repo.updateRun(active.id, { status: 'capturing', startedAt: new Date().toISOString() })
    expect(await startAppRun(deps, PROJECT, 'u1', ['i1'])).toEqual({ ok: false, status: 409, error: 'A run is already in progress for this project.' })
  })

  it('refuses while a sign-in window is open, also one that opened just before this start got its turn', async () => {
    const acquire = (): (() => void) => {
      windows.openOn = PROJECT
      return () => undefined
    }
    const error = 'The head auditor is signing in a test account. Try again once they have finished.'
    expect(await startAppRun({ ...deps, acquire }, PROJECT, 'u1', ['i1'])).toEqual({ ok: false, status: 409, error })
    expect(queued).toEqual([])
  })

  it('refuses when every account needs reconnecting, and starts while one of them does not', async () => {
    await appRepo.updateTestAccount('acc-teen', { connection: 'needs_reconnect' })
    const error = 'Every test account needs reconnecting. The head auditor can reconnect one, and an auditor can then start the check again.'
    expect(await startAppRun(deps, PROJECT, 'u1', ['i1'])).toEqual({ ok: false, status: 409, error })
    await appRepo.addTestAccount({ id: 'acc-adult', projectId: PROJECT, label: 'Adult 30', ageGroup: 'adult', age: 30, loginName: 'adult.login@example.test', handles: [], passwordCiphertext: 'cipher', createdBy: null })
    expect((await startAppRun(deps, PROJECT, 'u1', ['i1'])).ok).toBe(true)
  })

  it('shares the project lock and the daily cap with page runs', async () => {
    const release = deps.acquire(PROJECT)
    expect(await startAppRun(deps, PROJECT, 'u1', ['i1'])).toEqual({ ok: false, status: 409, error: 'Something else is starting on this project. Try again in a moment.' })
    release?.()

    await repo.saveSource(PROJECT, ['https://p.test/'], 'u1')
    for (let i = 0; i < MAX_RUNS_PER_PROJECT_PER_DAY - 1; i += 1) {
      const started = await startRun(deps, PROJECT, 'u1')
      if (!started.ok) throw new Error(started.error)
      await repo.updateRun(started.run.id, { status: 'completed' })
    }
    const app = await startAppRun(deps, PROJECT, 'u1', ['i1'])
    expect(app.ok).toBe(true)
    if (app.ok) await repo.updateRun(app.run.id, { status: 'completed' })
    const refusal = `This project has used its ${MAX_RUNS_PER_PROJECT_PER_DAY} runs for today. Try again tomorrow.`
    expect(await startAppRun(deps, PROJECT, 'u1', ['i1'])).toEqual({ ok: false, status: 429, error: refusal })
    expect(await startRun(deps, PROJECT, 'u1')).toEqual({ ok: false, status: 429, error: refusal })
  })
})

describe("startAppRun with another project's accounts", () => {
  beforeEach(async () => {
    await appRepo.updateTestAccount('acc-teen', { connection: 'connected', connectionCheckedAt: '2026-12-26T08:00:00.000Z' })
  })

  it('links the project to the one holding them before the run is made, and leaves both free again', async () => {
    let linkedTo: string | null | undefined
    const createRun: typeof repo.createRun = async (run) => {
      linkedTo = (await appRepo.getAppSource(NEW_PROJECT))?.sharedFromProjectId
      return repo.createRun(run)
    }
    const outcome = await startAppRun({ ...deps, repo: { ...repo, createRun } }, NEW_PROJECT, 'u1', ['i1'])
    expect(outcome).toMatchObject({ ok: true, run: { projectId: NEW_PROJECT } })
    expect(linkedTo).toBe(PROJECT)
    expect(deps.acquire(PROJECT)).not.toBeNull()
    expect(deps.acquire(NEW_PROJECT)).not.toBeNull()
  })

  it('refuses while the project holding them is busy, or signs one of them in', async () => {
    const release = deps.acquire(PROJECT)
    expect(await startAppRun(deps, NEW_PROJECT, 'u1', ['i1'])).toEqual({ ok: false, status: 409, error: 'Something else is starting on this project. Try again in a moment.' })
    release?.()
    windows.openOn = PROJECT
    const error = 'The head auditor is signing in one of these test accounts in another project. Try again once they have finished.'
    expect(await startAppRun(deps, NEW_PROJECT, 'u1', ['i1'])).toEqual({ ok: false, status: 409, error })
    expect(queued).toEqual([])
  })

  it('says where to reconnect them when every one needs it', async () => {
    await appRepo.linkAppSource(NEW_PROJECT, (await appRepo.getAppSource(PROJECT))!, 'u1')
    await appRepo.updateTestAccount('acc-teen', { connection: 'needs_reconnect' })
    const error = 'Every test account needs reconnecting. The head auditor can reconnect one in the project they belong to, and an auditor can then start the check again.'
    expect(await startAppRun(deps, NEW_PROJECT, 'u1', ['i1'])).toEqual({ ok: false, status: 409, error })
  })
})

describe('unfinishedAppItems', () => {
  it('returns the checked items that have steps and no app suggestion in the latest result run of the capture', async () => {
    const from = await finishedAppRun(['i1', 'i2', 'i3'], ['i2', 'i3'])
    await addStepFor(from.id, 'i1')
    await addStepFor(from.id, 'i2')
    await addSuggestionFor(from.id, 'i1')
    await addSuggestionFor(from.id, 'i2', 'pages')
    const capture = { projectId: PROJECT, capturedInRunId: from.id }
    expect(await unfinishedAppItems(repo, appRepo, capture, ['i1', 'i2', 'i3'])).toEqual(['i2'])
  })
})

describe('startReassess of an app run', () => {
  it('app re-assess copies source and checkedItemIds, and refuses "never opened" when nothing has steps', async () => {
    const from = await finishedAppRun(['i1', 'i3'], ['i1', 'i3'])
    expect(await startReassess(deps, PROJECT, 'u1', from.id, 'unfinished')).toEqual({
      ok: false,
      status: 409,
      error: 'The unchecked items were never opened in the app; start a new app run to check them.',
    })

    const all = await startReassess(deps, PROJECT, 'u1', from.id, 'all')
    expect(all.ok).toBe(true)
    if (!all.ok) return
    expect(all.run).toMatchObject({
      source: 'app',
      checkedItemIds: ['i1', 'i3'],
      capturedInRunId: from.id,
      scope: 'all',
      promptVersion: APP_PROMPT_VERSION,
    })
  })

  it('is refused on a server without a Claude key', async () => {
    const from = await finishedAppRun(['i1'], ['i1'])
    expect(await startReassess({ ...deps, hasClaude: false }, PROJECT, 'u1', from.id, 'all')).toEqual({ ok: false, status: 409, error: 'App checks need Claude. Add a Claude key first.' })
  })

  it('refuses an unfinished app re-assess with 409 when the server has no app repository', async () => {
    const from = await finishedAppRun(['i1'], ['i1'])
    await addStepFor(from.id, 'i1')
    const { appRepo: _appRepo, ...withoutApp } = deps
    expect(await startReassess(withoutApp, PROJECT, 'u1', from.id, 'unfinished')).toEqual({
      ok: false,
      status: 409,
      error: "Checking inside the app isn't configured on this server.",
    })
    expect(queued).toEqual([])
  })

  it('queues an unfinished re-assess when a checked item has steps and no suggestion', async () => {
    const from = await finishedAppRun(['i1', 'i3'], ['i3'])
    await addStepFor(from.id, 'i1')
    await addStepFor(from.id, 'i3')
    await addSuggestionFor(from.id, 'i1')
    const outcome = await startReassess(deps, PROJECT, 'u1', from.id, 'unfinished')
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.run).toMatchObject({
        source: 'app',
        checkedItemIds: ['i1', 'i3'],
        scope: 'unfinished',
        capturedInRunId: from.id,
        promptVersion: APP_PROMPT_VERSION,
      })
    }
  })

  it('refuses "Nothing is unfinished." when every checked item has its suggestion', async () => {
    const from = await finishedAppRun(['i1'], [])
    await addStepFor(from.id, 'i1')
    await addSuggestionFor(from.id, 'i1')
    expect(await startReassess(deps, PROJECT, 'u1', from.id, 'unfinished')).toEqual({ ok: false, status: 409, error: 'Nothing is unfinished.' })
  })

  it('a pages re-assess is unchanged: it copies no source', async () => {
    const run = await repo.createRun({ projectId: PROJECT, startedBy: 'u1', scope: 'all' })
    await repo.updateRun(run.id, { status: 'completed' })
    const outcome = await startReassess(deps, PROJECT, 'u1', run.id, 'all')
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.run).toMatchObject({ source: 'pages', checkedItemIds: [], capturedInRunId: run.id, promptVersion: PROMPT_VERSION })
  })
})
