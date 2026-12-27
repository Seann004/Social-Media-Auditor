import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { auditStateOf } from '../../../../src/features/evidence/appAuditPlan.js'
import type { SignInWindow } from '../../../../src/features/evidence/appSignInLive.js'
import { closeAllSignInWindows } from '../../../../src/features/evidence/appSignInLive.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { ClaudeLimitError } from '../../../../src/features/evidence/claudeCall.js'
import { AUDIT_MAX_SITTINGS, SHARED_SITTING_MS, SITTING_MS } from '../../../../src/features/evidence/config.js'
import { resetLiveRuns } from '../../../../src/features/evidence/liveRun.js'
import { endAuditNow } from '../../../../src/features/evidence/runner.js'
import { sweepStaleRuns } from '../../../../src/features/evidence/runStart.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { GroqLimitError } from '../../../../src/lib/groq.js'
import {
  ACTIVITY,
  createAuditWorld,
  DAY,
  FAMILY,
  HEAD,
  LIMIT,
  lookAt,
  MINUTE,
  NOT_SHOWN,
  patchOf,
  POSTS,
  SERVER,
  STARTER,
  WORDS,
  type AuditWorld,
  type AuditWorldOptions,
  type Call,
} from '../../../fixtures/auditWorld.js'
import { PROJECT_ID } from '../../../fixtures/appWorld.js'
import { openPath } from '../../../fixtures/checkWorld.js'
import { connectAccount } from '../../../fixtures/connectedAccounts.js'
import type { ScriptEntry } from '../../../fixtures/fakeAgent.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** What ends an audit early or makes it wait: money, time, other runs, and accounts the app or a person stands in the way of. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 8 })

const AS_TEEN: ScriptEntry = { type: 'switch_account', account: 'Teen 15' }
const AS_ADULT: ScriptEntry = { type: 'switch_account', account: 'Adult 30' }
const BOT_CHECK = 'The page is a bot check or an access block.'
const DAILY_LIMIT = 'The app says this test account reached its daily time limit.'
const ALL_STOPPED = `${NOT_SHOWN} The app stopped the test accounts before this could be looked for.`
const AI_LIMIT = 'AI limit reached (the daily limit, or the Claude credit is used up)'

let w: AuditWorld
const begin = async (options?: AuditWorldOptions): Promise<AuditWorld> => {
  w = await createAuditWorld(options)
  return w
}

afterEach(async () => {
  await closeAllSignInWindows()
  resetLiveRuns()
  await w.close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

afterAll(async () => {
  await closeBrowser()
})

/** Does something each time an item is judged. `nth` counts from 1. */
function onJudging(then: (nth: number, itemId: string) => void): void {
  const before = w.kit.judge.current
  let count = 0
  w.kit.judge.current = (input) => {
    count += 1
    then(count, input.items[0].id)
    return before(input)
  }
}
/** What each judgement costs from now on. */
function judgingCosts(tokensUsed: number): void {
  const before = w.kit.judge.current
  w.kit.judge.current = (input) => ({ ...before(input), tokensUsed })
}
/** How long the run waits, seen from now. */
const waitOf = (run: EvidenceRun): number => Date.parse(run.resumeAfter ?? '') - w.now()
const accountsUsed = async (run: EvidenceRun, itemId: string): Promise<string[]> => [
  ...new Set((await w.kit.appRepo.listSteps(run.id, itemId)).filter((s) => s.pageId !== null && s.outcome === 'done').flatMap((s) => s.accountLabel ?? [])),
]
const diesAtStep = (call: Call): boolean => call.name === 'addStep'

describe('what an audit may cost', () => {
  it('ends before an answer that could cost more than its limit', async () => {
    vi.stubEnv('EVIDENCE_AUDIT_MAX_USD', '0.1')
    await begin()
    judgingCosts(12_000)
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', error: 'The limit of $0.1 for one audit was reached; 4 items not checked.', uncheckedItemIds: ['words', 'records', 'family', 'limit'], tokensUsed: 24_020 })
    expect(await w.answers(run)).toEqual({ posts: 'yes', activity: 'yes' })
  })

  it("opens the app for no visit that there isn't enough left for", async () => {
    vi.stubEnv('EVIDENCE_AUDIT_MAX_USD', '0.1')
    const { kit } = await begin({ items: [FAMILY], saved: [POSTS] })
    judgingCosts(10_000)
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', error: 'The limit of $0.1 for one audit was reached; 1 item not checked.' })
    expect(kit.browserProvider).not.toHaveBeenCalled()
  })

  it.each([
    ["the AI's daily limit", () => new GroqLimitError(3_600)],
    ['no credit left', () => new ClaudeLimitError('credit')],
  ])('ends at %s, with the answers it has', async (_what, limit) => {
    await begin()
    onJudging((nth) => {
      if (nth === 3) throw limit()
    })
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', error: `${AI_LIMIT}; 4 items not checked.` })
    expect(await w.answers(run)).toEqual({ posts: 'yes', activity: 'yes' })
  })

  it('ends at such a limit in the middle of a visit too', async () => {
    const { kit } = await begin()
    kit.scripts.family = [
      AS_TEEN,
      () => {
        throw new GroqLimitError(3_600)
      },
    ]
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', error: `${AI_LIMIT}; 2 items not checked.`, uncheckedItemIds: ['family', 'limit'] })
    expect(await w.visits(run)).toEqual(['family'])
  })
})

describe('an account the app stops', () => {
  it('is used no more after a bot check, and the other one goes on', async () => {
    const { kit } = await begin({ items: [FAMILY, LIMIT], saved: [POSTS], connected: ['teen', 'adult'] })
    kit.scripts.family = [AS_TEEN, openPath('/settings/verify'), ...lookAt('/family', 'Teen 15', 'Adult 30')]
    kit.scripts.limit = lookAt('/settings/screen-time', 'Teen 15', 'Adult 30')
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'completed', error: null })
    // The item it was stopped on is looked for once more with the other one.
    expect(await w.visits(run)).toEqual(['family', 'family', 'limit'])
    expect(await w.answers(run)).toEqual({ family: 'yes', limit: 'yes' })
    const steps = await kit.appRepo.listSteps(run.id)
    const stoppedAt = steps.findIndex((s) => s.outcome === 'blocked')
    expect(steps[stoppedAt].accountLabel).toBe('Teen 15')
    expect(steps.slice(stoppedAt + 1).filter((s) => s.accountLabel === 'Teen 15')).toEqual([])
    expect(auditStateOf(run).setAside).toMatchObject({ 'acc-teen': { why: `Teen 15: ${BOT_CHECK}`, for: 'audit', until: null } })
  })

  it('leaves the rest with a reason when the app stops them all', async () => {
    const { kit } = await begin({ items: [FAMILY, LIMIT], saved: [POSTS], connected: ['teen', 'adult'] })
    kit.scripts.family = [AS_TEEN, openPath('/settings/verify'), AS_ADULT, openPath('/settings/verify')]
    const run = await w.turn(await w.newAudit())
    expect(run).toMatchObject({ status: 'partial', error: `1 item could not be checked. Adult 30: ${BOT_CHECK} Teen 15: ${BOT_CHECK}`, uncheckedItemIds: ['limit'] })
    expect((await w.suggestionOf(run, 'limit'))?.reason).toBe(ALL_STOPPED)
    expect((await w.suggestionOf(run, 'family'))?.flags.map((f) => f.type)).toContain('inaccessible')
  })

  it.each([
    ['the app had signed it out', '/settings'],
    ['a bot check had stopped it', '/settings/verify'],
  ])('is used again once a person has reconnected it, after %s', async (_what, at) => {
    const { kit, world } = await begin({ items: [FAMILY, LIMIT], saved: [POSTS], connected: ['adult', 'teen'] })
    if (at === '/settings') {
      world.social.setMode({ expireSessions: true })
      await kit.appRepo.claimPasswordTry(world.teen.id, null, new Date().toISOString())
      await connectAccount(world, kit.appRepo, world.adult)
    }
    let reconnected: Promise<void> | null = null
    kit.scripts.family = [
      AS_TEEN,
      ...(at === '/settings' ? [] : [openPath(at)]),
      AS_ADULT,
      () => {
        // While the other account goes on.
        reconnected = connectAccount(world, kit.appRepo, world.teen)
        return openPath('/filters')
      },
      ...lookAt('/family', 'Adult 30'),
    ]
    kit.scripts.limit = lookAt('/settings/screen-time', 'Teen 15', 'Adult 30')
    const run = await w.turn(await w.newAudit())
    expect(reconnected).not.toBeNull()
    expect(await accountsUsed(run, 'family')).toContain('Adult 30')
    expect(await accountsUsed(run, 'limit')).toEqual(['Teen 15'])
    expect(run).toMatchObject({ status: 'completed', error: null })
    expect(auditStateOf(run).setAside).toEqual({})
  })

  it('is waited for while a person signs it in, when it is the only one', async () => {
    const { world } = await begin({ items: [FAMILY], saved: [POSTS] })
    const window: SignInWindow = await w.signingIn(world.teen)
    const run = await w.newAudit()
    const waiting = await w.turn(run)
    expect(waiting).toMatchObject({ status: 'queued', finishedAt: null, currentItemId: null })
    expect(waitOf(waiting)).toBeGreaterThan(50_000)
    expect(waitOf(waiting)).toBeLessThanOrEqual(MINUTE)
    expect(await w.visits(run)).toEqual([])
    await window.cancel()
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'completed' })
    expect(await w.answers(run)).toEqual({ family: 'yes' })
    // That is no day of waiting for an account.
    expect(auditStateOf(done).nextDays).toBe(0)
  })
})

describe('an audit that is stopped at the moment it begins to wait', () => {
  it('ends then, not when its time has come', async () => {
    const { kit, world } = await begin({ items: [FAMILY], saved: [POSTS] })
    await w.signingIn(world.teen)
    const run = await w.newAudit()
    const stopAsItWaits = (call: Call): boolean => {
      if (patchOf(call)?.resumeAfter != null) void kit.repo.updateRun(run.id, { stopRequestedAt: new Date().toISOString(), stopRequestedBy: HEAD })
      return false
    }
    expect(await w.turn(run, { diesAt: stopAsItWaits })).toMatchObject({ status: 'partial', error: 'Stopped; 1 item not checked.', resumeAfter: null })
    expect(w.notices().map((n) => n.to)).toEqual([STARTER])
  })
})

describe("the app's daily time limit", () => {
  const LIMITED = { sectionBlock: { viewer: 'teen15', kind: 'time_limit' as const } }
  const limited = async (): Promise<EvidenceRun> => {
    const { kit, world } = await begin({ items: [FAMILY, LIMIT, ACTIVITY], saved: [POSTS] })
    world.social.setMode(LIMITED)
    for (const id of ['family', 'activity']) kit.scripts[id] = [AS_TEEN, openPath('/settings/screen-time'), ...lookAt('/settings/screen-time')]
    return w.newAudit()
  }

  it('makes the audit wait for the next day, at no cost, and then it goes on', async () => {
    const run = await limited()
    const waiting = await w.turn(run)
    expect(waiting).toMatchObject({ status: 'queued', finishedAt: null, error: null })
    expect(waitOf(waiting)).toBeGreaterThan(DAY - MINUTE)
    expect(waitOf(waiting)).toBeLessThanOrEqual(DAY)
    const spent = w.tokensSpent()
    expect(await w.later(DAY - 5 * MINUTE)).toEqual([])
    expect(w.tokensSpent()).toBe(spent)

    w.world.social.setMode({ sectionBlock: null })
    w.kit.scripts.family = lookAt('/family')
    w.kit.scripts.activity = lookAt('/settings')
    expect(await w.later(8 * MINUTE)).toEqual([run.id])
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'completed', error: null })
    expect(await w.answers(run)).toEqual({ family: 'yes', limit: 'yes', activity: 'yes' })
  })

  it('ends it with the reason after three such waits', async () => {
    const run = await limited()
    const done = await w.finish(run)
    expect(auditStateOf(done).nextDays).toBe(3)
    expect(w.now() - Date.now()).toBeGreaterThan(3 * DAY - MINUTE)
    expect(w.now() - Date.now()).toBeLessThan(3 * DAY + 30 * MINUTE)
    expect(await w.visits(run)).toEqual(['family', 'family', 'limit', 'limit'])
    expect(done).toMatchObject({ status: 'partial', error: `1 item could not be checked. Teen 15: ${DAILY_LIMIT}`, uncheckedItemIds: ['activity'] })
    expect((await w.suggestionOf(run, 'activity'))?.reason).toBe(ALL_STOPPED)
  })
})

describe('an app that cannot be opened', () => {
  it('is tried again after a while, and the audit waits meanwhile', async () => {
    const { kit } = await begin({ items: [FAMILY], saved: [POSTS] })
    kit.browserProvider.mockRejectedValueOnce(new Error('the browser did not start'))
    const run = await w.newAudit()
    const waiting = await w.turn(run)
    expect(waiting.status).toBe('queued')
    expect(waitOf(waiting)).toBeGreaterThan(14 * MINUTE)
    expect(waitOf(waiting)).toBeLessThanOrEqual(15 * MINUTE)
    expect(auditStateOf(waiting)).toMatchObject({ visits: {}, setAside: { 'acc-teen': { why: "Teen 15: The app couldn't be opened on this server.", for: 'moment' } } })
    expect(await w.finish(run)).toMatchObject({ status: 'completed' })
  })

  it('is said to be the reason when it never opens', async () => {
    const { kit } = await begin({ items: [FAMILY], saved: [POSTS] })
    kit.browserProvider.mockRejectedValue(new Error('the browser did not start'))
    const run = await w.newAudit()
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'partial', error: "1 item could not be checked. Teen 15: The app couldn't be opened on this server.", uncheckedItemIds: ['family'] })
    expect((await w.suggestionOf(run, 'family'))?.reason).toBe(`${NOT_SHOWN} The app's pages couldn't be read, so this wasn't looked for in the app.`)
  })

  it('is left alone after it took the server down three times in a row', async () => {
    await begin({ items: [FAMILY, LIMIT, WORDS], saved: [POSTS] })
    const run = await w.newAudit()
    await w.turn(run, { diesAt: diesAtStep })
    await w.backAgain(run, { diesAt: diesAtStep })
    const cut = await w.backAgain(run, { diesAt: diesAtStep })
    expect(auditStateOf(cut)).toMatchObject({ visits: { family: 2, limit: 1 }, cutOff: 3 })
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'partial', error: '3 items could not be checked. The server stopped several times while the app was open.', uncheckedItemIds: ['family', 'limit', 'words'] })
    expect((await w.suggestionOf(run, 'family'))?.reason).toBe(`${NOT_SHOWN} Two visits to look for this were cut off.`)
    expect((await w.suggestionOf(run, 'words'))?.reason).toBe(`${NOT_SHOWN} The server stopped several times while the app was open, so this wasn't looked for.`)
  })
})

describe('the turns of an audit', () => {
  it('lets another run go first after 20 minutes, and ends the same', async () => {
    await begin({ items: [POSTS, ACTIVITY, WORDS] })
    w.queue.waiting = 1
    onJudging((nth) => {
      if (nth === 2) w.passes(SHARED_SITTING_MS)
    })
    const run = await w.newAudit()
    const resting = await w.turn(run)
    expect(resting).toMatchObject({ status: 'queued', resumeAfter: null, finishedAt: null, categoriesDone: 2 })
    expect(w.queue.lined).toEqual([run.id])
    const done = await w.finish(run)
    expect(done).toMatchObject({ status: 'completed', categoriesDone: 3 })
    expect(w.judgedItems()).toEqual(['posts', 'activity', 'words'])
  })

  it('does something in each of them, however little time it has', async () => {
    await begin({ items: [POSTS, WORDS] })
    onJudging(() => w.passes(SITTING_MS))
    const run = await w.newAudit()
    expect(await w.turn(run)).toMatchObject({ status: 'queued', categoriesDone: 1 })
    expect(await w.turn(run)).toMatchObject({ status: 'completed', categoriesDone: 2 })
  })

  it('does something also when its time was over before it could begin', async () => {
    await begin({ items: [POSTS, WORDS] })
    w.queue.waiting = 1
    let isLate = false
    const slowStart = (call: Call): boolean => {
      if (!isLate && call.name === 'listChecklistItems') {
        isLate = true
        w.passes(SHARED_SITTING_MS)
      }
      return false
    }
    expect(await w.turn(await w.newAudit(), { diesAt: slowStart })).toMatchObject({ status: 'queued', categoriesDone: 1 })
  })

  it('goes on in the next one when the saved screens are gone by then', async () => {
    const { kit } = await begin({ items: [POSTS, WORDS] })
    onJudging(() => w.passes(SITTING_MS))
    const run = await w.newAudit()
    await w.turn(run)
    vi.spyOn(kit.repo, 'listCollectRuns').mockResolvedValue([])
    const done = await w.finish(run)
    expect(await w.answers(run)).toMatchObject({ posts: 'yes' })
    expect(done.error ?? '').not.toContain('nothing was audited')
    expect(auditStateOf(done).ending).toBe('done')
  })

  it('goes on in the next one when its time is cut short', async () => {
    const { kit } = await begin({ items: [POSTS, WORDS] })
    const deps = w.deps()
    const askMap = deps.app!.askMap!
    const slowly: typeof askMap = async (question) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      return askMap(question)
    }
    const run = await w.newAudit()
    const cut = await w.turn(run, { deps: { app: { ...deps.app!, askMap: slowly }, runTimeoutMs: 700 } })
    expect(cut).toMatchObject({ status: 'queued', categoriesDone: 0 })
    expect(await kit.repo.listSuggestions(run.id)).toEqual([])
    expect(await w.finish(run)).toMatchObject({ status: 'completed', uncheckedItemIds: [] })
  })

  it('ends with its answers after the last one', async () => {
    const { kit } = await begin({ items: [POSTS, ACTIVITY, WORDS] })
    onJudging(() => w.passes(SITTING_MS))
    const run = await w.newAudit()
    await kit.repo.updateRun(run.id, { jobState: { sittings: AUDIT_MAX_SITTINGS - 1 } })
    const done = await w.turn(run)
    expect(done).toMatchObject({ status: 'partial', error: 'The run ran out of time; 2 items not checked.', uncheckedItemIds: ['activity', 'words'] })
    expect(await w.answers(run)).toEqual({ posts: 'yes' })
  })

  it('begins no more of them than that', async () => {
    const { kit } = await begin({ items: [POSTS] })
    const run = await w.newAudit()
    await kit.repo.updateRun(run.id, { jobState: { sittings: AUDIT_MAX_SITTINGS } })
    expect(await w.turn(run)).toMatchObject({ status: 'partial', error: 'The run ran out of time; 1 item not checked.' })
    expect(kit.aiCalls).toEqual([])
  })
})

describe("while the app's screens are being saved", () => {
  const saving = (over: { server?: string; lastSeenAt?: string } = {}): Promise<EvidenceRun> =>
    w.kit.repo
      .createRun({ projectId: PROJECT_ID, startedBy: null, scope: 'all', source: 'app', kind: 'collect', server: over.server ?? SERVER })
      .then((run) => w.kit.repo.updateRun(run.id, { status: 'capturing', lastSeenAt: over.lastSeenAt ?? new Date().toISOString() }))

  it.each([
    ['here', SERVER],
    ['on another server', 'railway:other'],
  ])('an audit waits a minute at a time and asks the AI nothing: %s', async (_where, server) => {
    const { kit } = await begin({ items: [POSTS] })
    const collect = await saving({ server })
    const run = await w.newAudit()
    const waiting = await w.turn(run)
    expect(waiting).toMatchObject({ status: 'queued', finishedAt: null })
    expect(waitOf(waiting)).toBeGreaterThan(50_000)
    expect(waitOf(waiting)).toBeLessThanOrEqual(MINUTE)
    expect(kit.aiCalls).toEqual([])
    // Waiting costs none of its turns.
    expect(auditStateOf(waiting).sittings).toBe(0)
    await kit.repo.updateRun(collect.id, { status: 'completed', finishedAt: new Date().toISOString() })
    expect(await w.finish(run)).toMatchObject({ status: 'completed' })
  })

  it('an audit that is stopped meanwhile ends at once', async () => {
    const { kit } = await begin({ items: [POSTS] })
    await saving()
    const run = await w.newAudit()
    expect(await w.turn(run)).toMatchObject({ status: 'queued' })
    await kit.repo.updateRun(run.id, { stopRequestedAt: new Date().toISOString(), stopRequestedBy: HEAD })
    await w.later(2 * MINUTE)
    expect(await w.turn(run)).toMatchObject({ status: 'partial', error: 'Stopped; 1 item not checked.' })
    expect(kit.aiCalls).toEqual([])
  })

  it('it waits for none that was lost with its server', async () => {
    const { kit } = await begin({ items: [POSTS] })
    const collect = await saving({ server: 'railway:other', lastSeenAt: new Date(Date.now() - 11 * MINUTE).toISOString() })
    expect(await w.turn(await w.newAudit())).toMatchObject({ status: 'completed' })
    expect(await kit.repo.getRun(collect.id)).toMatchObject({ status: 'failed' })
  })
})

describe('an audit whose server is gone for good', () => {
  /** An audit of another server, which has answered one of its items. */
  async function elsewhere(silentFor: number): Promise<EvidenceRun> {
    const run = await w.newAudit({ server: 'local:switched-off' })
    await w.turn(run, { diesAt: (call) => call.name === 'askMap' && w.judgedItems().length === 1 })
    return w.kit.repo.updateRun(run.id, { server: 'local:switched-off', lastSeenAt: new Date(Date.now() - silentFor).toISOString() })
  }
  const openTheProject = (): Promise<EvidenceRun | null> =>
    sweepStaleRuns({ repo: w.kit.repo, server: SERVER, now: w.now, endLostAudit: (run) => endAuditNow(run, w.deps(), 'lost') }, PROJECT_ID)

  it('ends with the answers it has when somebody opens the project after 11 minutes', async () => {
    const { kit } = await begin({ items: [POSTS, ACTIVITY, WORDS], connected: [] })
    const run = await elsewhere(11 * MINUTE)
    expect(await openTheProject()).toBeNull()
    expect(await kit.repo.getRun(run.id)).toMatchObject({
      status: 'partial',
      error: 'The server working on it stopped answering; 2 items not checked.',
      uncheckedItemIds: ['activity', 'words'],
      server: SERVER,
      categoriesDone: 1,
    })
    expect(await w.answers(run)).toEqual({ posts: 'yes' })
    expect(w.judgedItems()).toEqual(['posts'])
    expect(w.notices().map((n) => n.to)).toEqual([HEAD, STARTER])
    // Opened once more, nothing happens again.
    expect(await openTheProject()).toBeNull()
    expect(w.notices()).toHaveLength(2)
  })

  it('goes on when that server was heard from 9 minutes ago', async () => {
    await begin({ items: [POSTS, ACTIVITY, WORDS], connected: [] })
    const run = await elsewhere(9 * MINUTE)
    expect(await openTheProject()).toMatchObject({ id: run.id, status: 'assessing' })
    expect(w.notices()).toEqual([])
  })

  it('is left to its server when that comes back at the very moment', async () => {
    const { kit } = await begin({ items: [POSTS, ACTIVITY, WORDS], connected: [] })
    const run = await elsewhere(11 * MINUTE)
    // It was heard from after the page had read the run.
    await kit.repo.updateRun(run.id, { lastSeenAt: new Date().toISOString() })
    await endAuditNow(run, w.deps(), 'lost')
    expect(await kit.repo.getRun(run.id)).toMatchObject({ status: 'assessing', finishedAt: null, server: 'local:switched-off' })
    expect(w.notices()).toEqual([])
  })
})
