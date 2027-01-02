import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { auditMemoryOf, visitForMissingEvidence, type AuditMemory, type Visit, type VisitInput } from '../../../../src/features/evidence/appAuditItem.js'
import { closeCheckSetup, openCheckSetup, type CheckSetup } from '../../../../src/features/evidence/appRunSetup.js'
import type { AppAction, AppChange, AppSource, AppStep, TestAccount } from '../../../../src/features/evidence/appTypes.js'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { resetLiveRuns } from '../../../../src/features/evidence/liveRun.js'
import { createMeter, RunGoneError, type ResolvedDeps, type RunCtx } from '../../../../src/features/evidence/runnerShared.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { GroqLimitError } from '../../../../src/lib/groq.js'
import { createAppRunKit, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { PROJECT_ID, startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { on, openPath } from '../../../fixtures/checkWorld.js'
import { connectAccount } from '../../../fixtures/connectedAccounts.js'
import type { ScriptEntry } from '../../../fixtures/fakeAgent.js'
import { HELP_TEEN_TEXT, startHelpSite, type HelpSite } from '../../../fixtures/helpSite.js'
import { answering } from '../../../fixtures/judgeKit.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { item } from '../../../fixtures/runnerWorld.js'
import { finishedSaving, savePages, saveSweep, type SavedPage } from '../../../fixtures/savedScreens.js'

/** While on, every page read fails, as a page that never loads on a slow server. */
const failReads = vi.hoisted(() => ({ on: false }))

vi.mock('../../../../src/features/evidence/appRead.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../src/features/evidence/appRead.js')>()
  return {
    ...original,
    readAppView: (...args: Parameters<typeof original.readAppView>) => (failReads.on ? Promise.reject(new Error('page did not load')) : original.readAppView(...args)),
  }
})

/** An audit's visit to the practice app, for an item that the saved screens left open. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 4 })

const POSTS = item('i1', 'Privacy', 'Can a teenager choose who sees their posts?')
const FAMILY = item('i2', 'Family', 'Can a parent account be paired with a teen account?')
const FAMILY_TEXT = 'Pair a parent account with a teen account.'
const SECTIONS = ['privacy', 'notifications', 'contact', 'messaging', 'sharing', 'cleanup'].map((name) => `/settings/${name}`)
const PLENTY = 400_000
const FINISH: Extract<AppAction, { type: 'finish' }> = { type: 'finish', observations: 'Seen.', evidenceSteps: [] }
const BOT_CHECK = 'The page is a bot check or an access block.'
const switchTo = (label: string): ScriptEntry => ({ type: 'switch_account', account: label })
const toggle = on('switch', 'Private account', 'toggle')

let world: AppWorld
let kit: AppRunKit
let run: EvidenceRun
let ctx: RunCtx
let stopRun: AbortController
let setup: CheckSetup | null
const tellReconnect = vi.fn(async () => undefined)

beforeEach(async () => {
  failReads.on = false
  setup = null
  tellReconnect.mockClear()
  await begin()
})

afterEach(async () => {
  if (setup !== null) await closeCheckSetup(ctx, setup)
  resetLiveRuns()
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

/** The practice app with two connected accounts, and an audit of it that has begun. */
async function begin(helpSite?: HelpSite): Promise<void> {
  if (helpSite !== undefined) await world.close()
  world = await startAppWorld(helpSite === undefined ? {} : { extraPrivateHosts: [helpSite.host] })
  if (helpSite !== undefined) world.social.setMode({ helpCentreUrl: `${helpSite.url}/` })
  kit = await createAppRunKit(world, [POSTS, FAMILY])
  await kit.appRepo.saveAppSource(PROJECT_ID, { appUrl: `${world.social.url}/landing`, loginDomains: [] }, null)
  for (const account of [world.teen, world.adult]) await connectAccount(world, kit.appRepo, account)
  run = await kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all', source: 'app', kind: 'audit' })
  stopRun = new AbortController()
  const app = { ...kit.deps.app!, autoSignIn: true, secondLookMs: 0, notices: { tellReconnect } }
  const deps = { ...kit.deps, embedder: null, code: null, queue: null, now: Date.now, app } as ResolvedDeps
  ctx = { run, deps, signal: stopRun.signal, robots: null, browser: kit.deps.browserProvider!, stopRequested: () => stopRun.signal.aborted }
}

const appOf = async (): Promise<{ source: AppSource; accounts: TestAccount[] }> => ({
  source: (await kit.appRepo.getAppSource(PROJECT_ID)) as AppSource,
  accounts: await kit.appRepo.listTestAccounts(PROJECT_ID),
})
const memoryNow = async (): Promise<AuditMemory> => auditMemoryOf(ctx, kit.appRepo, await appOf(), 'TikTok')

interface Before {
  /** The teenager's screens that were saved before the audit. */
  saved?: SavedPage[]
  swept?: string[]
  runCap?: number
  autoOpenSettings?: boolean
}

/** Opens the app as an audit does for its first visit. Gives what the audit knows of the app by then. */
async function open({ saved = [], swept = [], runCap = PLENTY, autoOpenSettings = false }: Before = {}): Promise<AuditMemory> {
  const { source, accounts } = await appOf()
  if (saved.length > 0) {
    const saving = await finishedSaving(kit, { app: source, who: accounts, state: { swept } })
    await savePages(kit, saving.id, world.teen, saved.map((page) => ({ ...page, at: `${world.social.url}${page.at}` })))
    if (swept.length > 0) await saveSweep(kit, saving.id, world.teen, ['Privacy'], `${world.social.url}/settings`)
  }
  ctx = { ...ctx, deps: { ...ctx.deps, app: { ...ctx.deps.app!, autoOpenSettings } } }
  setup = await openCheckSetup(ctx, { platform: 'TikTok', items: [POSTS, FAMILY], runCap, meter: createMeter() })
  return memoryNow()
}

const BOTH = new Set(['acc-teen', 'acc-adult'])
const visit = (memory: AuditMemory, of: AssessItem = FAMILY, over: Partial<VisitInput> = {}): Promise<Visit> =>
  visitForMissingEvidence(ctx, setup as CheckSetup, of, memory, { usable: BOTH, leftChanged: [], ...over })

const stepsOf = (itemId: string): Promise<AppStep[]> => kit.appRepo.listSteps(run.id, itemId)
/** The paths of the app's pages that the audit saved, in the order opened. */
const pathsSaved = async (): Promise<string[]> => (await kit.repo.listPages(run.id)).map((p) => new URL(p.finalUrl ?? p.url).pathname)
const pathsKept = async (memory: AuditMemory): Promise<string[]> => {
  const pages = new Map((await kit.repo.listPages(run.id)).map((p) => [p.id, p.finalUrl ?? p.url]))
  return memory.visited.map((s) => new URL(pages.get(s.pageId ?? '') ?? 'about:blank').pathname)
}
/** The teenager's account is private from the start, so a visit that flips the switch makes it public. */
const isPutBack = (): boolean => world.social.state().privateAccount.teen15 === true

describe('a visit', () => {
  it('looks for what is missing as an account that is signed in already, and gives the answer with the page that shows it', async () => {
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/family'), { ...FINISH, evidenceSteps: [2] }]
    kit.judge.current = answering({}, [FAMILY_TEXT])
    const typed = world.social.state().loginAttempts.length
    const limited = vi.spyOn(AbortSignal, 'timeout')
    const before = await open()
    const visited = await visit(before)

    expect(visited).toMatchObject({ setAside: [], leftChanged: [], stop: null })
    expect(visited.judgement).toMatchObject({ result: 'yes', verifiedAnswer: true })
    expect(await pathsSaved()).toEqual(['/landing', '/family'])
    expect(world.social.state().loginAttempts).toHaveLength(typed)
    const stored = await visited.judgement?.store()
    expect(stored).toMatchObject({ itemId: 'i2', runId: run.id, source: 'app', quotes: [{ quoteText: FAMILY_TEXT, verified: true, highlightScreenshotPath: expect.stringMatching(/highlight-/) }] })
    // Its screens are read for the items after it, and by a server that takes the audit over.
    expect(await pathsKept(visited.memory)).toEqual(['/landing', '/family'])
    // A memory that is read back starts anew, so what it began with is its own.
    expect({ ...visited.memory, swept: before.swept, atStart: null }).toEqual({ ...(await memoryNow()), atStart: null })
    expect(limited).toHaveBeenCalledWith(600_000)
  })

  it('leaves no page of the app open, which would fill the memory until the next one', async () => {
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/family'), FINISH]
    await visit(await open())
    expect(world.browser.contexts().flatMap((c) => c.pages())).toHaveLength(0)
  })

  it('opens no settings section again that was saved', async () => {
    world.social.setMode({ settingsMenu: true })
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/settings'), FINISH]
    const visited = await visit(await open({ autoOpenSettings: true, saved: [{ at: '/settings/privacy', texts: ['Who can see your posts, as saved before'] }], swept: SECTIONS.slice(1).map((path) => `acc-teen|${path}`) }))
    // Only the one that wasn't, and those pages it can't open itself.
    expect(await pathsSaved()).toEqual(['/landing', '/settings', '/settings/privacy', '/settings/privacy'])
    expect([...visited.memory.swept]).toEqual(expect.arrayContaining(SECTIONS.map((path) => `acc-teen|${path}`)))
    // The items after it are still judged from the saved screen too.
    expect([...visited.memory.passages.values()].flat().map((p) => p.text)).toContain('Who can see your posts, as saved before')
  })

  it('tells the AI which screens were judged for the item already: the 30 that fit it best, the best last', async () => {
    const others = Array.from({ length: 35 }, (_, i) => ({ at: `/saved/${i}`, title: `Saved ${i}`, texts: [`Section ${i}: choose a colour for your chat number ${i}.`] }))
    const memory = await open({ saved: [{ at: '/saved/posts', title: 'Posts', texts: ['A teenager can choose who sees their posts here.'] }, ...others], swept: ['acc-teen|/settings'] })
    kit.scripts.i1 = [FINISH, switchTo('Teen 15'), openPath('/find'), FINISH]
    await visit(memory, POSTS)
    const [prompt] = kit.prompts
    expect(prompt.seenAreJudged).toBe(true)
    expect(prompt.seenScreens).toHaveLength(30)
    expect(prompt.seenScreens?.at(-1)).toBe(`Teen 15 | Posts | ${world.social.url}/saved/posts`)
    expect(prompt.seenScreens?.join('\n')).not.toContain('/settings')
    // So a finish on them alone is refused.
    expect((await stepsOf('i1'))[0]).toMatchObject({ outcome: 'refused' })
  })

  it('uses only the accounts it may', async () => {
    kit.scripts.i2 = [switchTo('Teen 15'), switchTo('Adult 30'), openPath('/family'), FINISH]
    const visited = await visit(await open(), FAMILY, { usable: new Set(['acc-adult']) })
    const steps = await stepsOf('i2')
    expect(steps[0]).toMatchObject({ outcome: 'refused', refusalReason: "Teen 15 can't be used in this run: it isn't in use in this audit at the moment" })
    expect(new Set(steps.filter((s) => s.pageId !== null).map((s) => s.accountLabel))).toEqual(new Set(['Adult 30']))
    expect(visited.setAside).toEqual([])
  })

  it('goes on with the step numbers of an earlier one for the same item', async () => {
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/find'), FINISH, switchTo('Teen 15'), openPath('/family'), FINISH]
    const first = await visit(await open())
    const known = (await stepsOf('i2')).length
    await visit(first.memory)
    const positions = (await stepsOf('i2')).map((s) => s.position)
    expect(positions).toEqual(positions.map((_, i) => i + 1))
    expect(positions.length).toBeGreaterThan(known)
    expect(kit.prompts.at(-1)?.firstStep).toBe(known + 1)
  })

  it('numbers the steps of each item from one', async () => {
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/family'), FINISH]
    kit.scripts.i1 = [switchTo('Teen 15'), openPath('/find'), FINISH]
    const { memory } = await visit(await open())
    await visit(memory, POSTS)
    expect((await stepsOf('i1'))[0].position).toBe(1)
  })

  it('finds and judges with the help pages it searches', async () => {
    const help = await startHelpSite({ search: true })
    try {
      await begin(help)
      kit.scripts.i1 = [switchTo('Teen 15'), openPath('/home'), { type: 'search_help', text: 'private account' }, FINISH]
      const visited = await visit(await open(), POSTS)
      expect(kit.judged[0].passages.map((p) => p.text)).toContain(HELP_TEEN_TEXT)
      expect([...(visited.memory.help?.urlOf.values() ?? [])]).toContain(`${help.url}/teen-accounts`)
    } finally {
      await help.close()
    }
  })

  it('keeps the sign-ins as the app renewed them, should the server stop right after it', async () => {
    world.social.setMode({ renewSessions: true })
    // The last page of the visit renews the sign-in once more.
    const [before, after] = [[switchTo('Teen 15'), openPath('/family'), openPath('/filters'), openPath('/landing'), FINISH], [switchTo('Teen 15'), openPath('/family'), openPath('/filters'), FINISH, FINISH]]
    kit.scripts.i2 = [...before, ...after]
    const { memory } = await visit(await open())
    const typed = world.social.state().loginAttempts.length
    const known = (await stepsOf('i2')).length
    // A server that starts anew knows only what was stored.
    const left = setup as CheckSetup
    setup = await openCheckSetup(ctx, { platform: 'TikTok', items: [FAMILY], runCap: PLENTY, meter: createMeter() })
    left.endSessions()
    await visit(memory)
    expect((await stepsOf('i2')).slice(known).map((s) => s.line.replace(/^Step \d+ · /, '')).slice(0, 2)).toEqual(['Teen 15 · switched to Teen 15 → page /landing opened', 'Teen 15 · opened /family → page /family opened'])
    expect(world.social.state().loginAttempts).toHaveLength(typed)
  })
})

describe('an account a visit is stopped on', () => {
  it('is set aside for the audit at a bot check; nobody is waited for, and the item is judged from what was seen', async () => {
    kit.scripts.i1 = [switchTo('Teen 15'), openPath('/settings/privacy'), openPath('/settings/verify'), openPath('/family')]
    const visited = await visit(await open(), POSTS)
    expect(visited.setAside).toEqual([{ accountId: 'acc-teen', why: `Teen 15: ${BOT_CHECK}`, for: 'audit' }])
    expect(visited.stop).toBeNull()
    expect(kit.judged).toHaveLength(1)
    expect((await visited.judgement?.store())?.flags.map((f) => f.type)).toContain('inaccessible')
    expect((await stepsOf('i1')).map((s) => s.line).join('\n')).not.toMatch(/waiting/i)
    expect(await pathsKept(visited.memory)).toEqual(expect.arrayContaining(['/landing', '/settings/privacy']))
  })

  it('leaves the item unjudged when that was the first page', async () => {
    await kit.appRepo.saveAppSource(PROJECT_ID, { appUrl: `${world.social.url}/checking-forever`, loginDomains: [] }, null)
    kit.scripts.i2 = [switchTo('Teen 15')]
    const visited = await visit(await open())
    expect(visited).toMatchObject({ judgement: null, stop: null, setAside: [{ accountId: 'acc-teen', for: 'audit' }] })
    expect(kit.judged).toEqual([])
    expect(visited.memory.visited).toEqual([])
  })

  it("is set aside until the next day at the app's daily limit, and the audit goes on", async () => {
    world.social.setMode({ settingsMenu: true, extraMenuHtml: '<a href="/settings/screen-time">Screen time</a>', sectionBlock: { viewer: 'teen15', kind: 'time_limit' } })
    kit.scripts.i1 = [switchTo('Teen 15'), openPath('/settings/privacy'), openPath('/settings/screen-time'), openPath('/family')]
    const visited = await visit(await open(), POSTS)
    expect(visited.setAside).toEqual([{ accountId: 'acc-teen', why: 'Teen 15: The app says this test account reached its daily time limit.', for: 'day' }])
    expect(visited.stop).toBeNull()
    expect(kit.judged).toHaveLength(1)
  })

  it("is set aside for a while when its pages can't be read", async () => {
    kit.scripts.i2 = [
      switchTo('Teen 15'),
      () => {
        failReads.on = true
        return openPath('/family')
      },
    ]
    const visited = await visit(await open(), FAMILY, { usable: new Set(['acc-teen']) })
    expect(visited.setAside).toEqual([{ accountId: 'acc-teen', why: 'Teen 15: its pages could not be loaded on this server.', for: 'moment' }])
    expect(visited).toMatchObject({ judgement: null, stop: null })
    expect(kit.judged).toEqual([])
  })

  it("isn't set aside when it needs a person to sign it in: that is on the account already, and told once", async () => {
    world.social.setMode({ expireSessions: true })
    await kit.appRepo.updateTestAccount('acc-teen', { passwordTriedAt: new Date(Date.now() - 3_600_000).toISOString() })
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/family'), FINISH]
    const visited = await visit(await open(), FAMILY, { usable: new Set(['acc-teen']) })
    expect(visited).toMatchObject({ judgement: null, setAside: [], stop: null })
    expect(await kit.appRepo.getTestAccount('acc-teen')).toMatchObject({ connection: 'needs_reconnect' })
    expect(tellReconnect).toHaveBeenCalledTimes(1)
    expect(await pathsSaved()).toEqual([])
  })
})

describe('what a visit changed in the app', () => {
  const OTHER = { id: 'other', itemId: 'i1' } as AppChange

  it('is put back when its time is up, and the item is judged from what it saw; screens of that account are not kept', async () => {
    const timeUp = new AbortController()
    kit.scripts.i2 = [
      switchTo('Teen 15'),
      openPath('/settings'),
      toggle,
      () => {
        timeUp.abort()
        return openPath('/family')
      },
    ]
    const visited = await visit(await open(), FAMILY, { timeUp: timeUp.signal })
    expect(visited).toMatchObject({ stop: null, leftChanged: [] })
    expect(visited.judgement).not.toBeNull()
    expect(kit.judged).toHaveLength(1)
    expect(isPutBack()).toBe(true)
    expect((await kit.appRepo.listChanges(run.id)).map((c) => [c.itemId, c.restored])).toEqual([['i2', true]])
    expect(visited.memory.visited).toEqual([])
  })

  it('is put back after the picture of its proof was taken', async () => {
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/settings'), toggle, openPath('/family'), FINISH]
    kit.judge.current = answering({}, [FAMILY_TEXT])
    const visited = await visit(await open())
    expect(isPutBack()).toBe(true)
    expect((await visited.judgement?.store())?.quotes[0].highlightScreenshotPath).toMatch(/highlight-/)
  })

  it("is handed on when it can't be put back, and tried again by the item's next visit", async () => {
    kit.scripts.i2 = [
      switchTo('Teen 15'),
      openPath('/settings'),
      toggle,
      openPath('/find'),
      () => {
        world.social.setMode({ hidePrivacySwitch: true })
        return FINISH
      },
      switchTo('Adult 30'),
      openPath('/find'),
      openPath('/family'),
      openPath('/home'),
      () => {
        world.social.setMode({ hidePrivacySwitch: false })
        return FINISH
      },
    ]
    const first = await visit(await open(), FAMILY, { leftChanged: [OTHER] })
    expect(first.leftChanged).toEqual([OTHER, expect.objectContaining({ itemId: 'i2', control: 'Private account', restored: false })])
    expect(isPutBack()).toBe(false)
    const second = await visit(first.memory, FAMILY, { leftChanged: first.leftChanged })
    expect(kit.prompts.at(-1)?.leftChanged.join('\n')).toContain('"Private account"')
    expect(second.leftChanged).toEqual([OTHER])
    expect(isPutBack()).toBe(true)
  })

  // The step the AI had chosen by then is still done, and nothing after it.
  it.each<[string, () => void, 'timeout' | 'limit', string]>([
    ['the audit is stopped', () => stopRun.abort(), 'timeout', 'opened /family'],
    [
      "the AI's limit is reached",
      () => {
        throw new GroqLimitError(3_600)
      },
      'limit',
      'toggled switch "Private account"',
    ],
  ])('is put back when %s, which ends the visit without a judgement', async (_what, happens, stop, lastStep) => {
    kit.scripts.i2 = [
      switchTo('Teen 15'),
      openPath('/settings'),
      toggle,
      () => {
        happens()
        return openPath('/family')
      },
      openPath('/find'),
    ]
    const visited = await visit(await open())
    expect(visited).toMatchObject({ judgement: null, stop })
    expect(kit.judged).toEqual([])
    expect(isPutBack()).toBe(true)
    expect((await stepsOf('i2')).at(-1)?.line).toContain(lastStep)
  })

  it('is put back when the database fails in the middle, and the audit is told of that failure', async () => {
    const add = kit.appRepo.addStep.bind(kit.appRepo)
    kit.scripts.i2 = [
      switchTo('Teen 15'),
      openPath('/settings'),
      toggle,
      () => {
        vi.spyOn(kit.appRepo, 'addStep').mockRejectedValueOnce(new Error('the database is down')).mockImplementation(add)
        return openPath('/family')
      },
    ]
    await expect(visit(await open())).rejects.toThrow('the database is down')
    expect(isPutBack()).toBe(true)
  })
})

describe('a visit that comes to nothing', () => {
  it('leaves the item open when its time is up before it saw a page', async () => {
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/family'), FINISH]
    const visited = await visit(await open(), FAMILY, { timeUp: AbortSignal.abort() })
    expect(visited).toMatchObject({ judgement: null, stop: null, setAside: [] })
    expect(kit.aiCalls).toEqual([])
  })

  it('leaves the item open when the AI fails', async () => {
    kit.scripts.i2 = [
      switchTo('Teen 15'),
      () => {
        throw new Error('the AI is down')
      },
    ]
    expect(await visit(await open())).toMatchObject({ judgement: null, stop: null, setAside: [] })
    expect(kit.judged).toEqual([])
  })

  it.each<[string, Error, 'limit' | null]>([
    ['leaves the item open when it cannot be judged', new Error('the AI is down'), null],
    ["ends the audit when the AI's limit is reached at its judgement", new GroqLimitError(3_600), 'limit'],
  ])('%s, and its screens are kept', async (_what, failure, stop) => {
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/family'), FINISH]
    kit.judge.current = () => {
      throw failure
    }
    const visited = await visit(await open())
    expect(visited).toMatchObject({ judgement: null, stop })
    expect(await pathsKept(visited.memory)).toEqual(['/landing', '/family'])
  })

  it("keeps the item's answer when its screens can't be read back for the items after it", async () => {
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/family'), FINISH]
    const memory = await open()
    const read = kit.repo.listPassagesOfPages.bind(kit.repo)
    vi.spyOn(kit.repo, 'listPassagesOfPages').mockImplementation(async (ids) => {
      if (kit.judged.length > 0) throw new Error('the database is down')
      return read(ids)
    })
    const visited = await visit(memory)
    expect(visited.judgement?.result).toBe('yes')
    expect(visited.memory.visited).toEqual([])
  })

  it('ends the audit when its project was deleted meanwhile', async () => {
    kit.scripts.i2 = [switchTo('Teen 15'), openPath('/family'), FINISH]
    const memory = await open()
    kit.judge.current = () => {
      vi.spyOn(kit.repo, 'listPassagesOfPages').mockRejectedValue(new Error('no such run'))
      vi.spyOn(kit.repo, 'getRun').mockResolvedValue(null)
      return answering({}, [FAMILY_TEXT])({ items: [FAMILY], passages: [], platform: 'TikTok', apiKey: '', model: '' })
    }
    await expect(visit(memory)).rejects.toBeInstanceOf(RunGoneError)
  })
})

describe("a visit near the audit's limit", () => {
  const PATHS = ['/find', '/family', '/home', '/settings', '/settings/privacy', '/settings/contact', '/settings/sharing', '/settings/messaging']

  it('gets what is left after its judgement is paid for', async () => {
    kit.stepTokens.current = 3_000
    kit.scripts.i2 = [switchTo('Teen 15'), ...PATHS.map(openPath)]
    const visited = await visit(await open({ runCap: 46_200 }))
    // 46,200 less one step and one judgement leaves 8,200: the third step passes it.
    expect(kit.aiCalls.map((c) => c.kind)).toEqual(['step', 'step', 'step', 'judge'])
    expect(visited).toMatchObject({ stop: null })
    expect(visited.judgement).not.toBeNull()
  })

  it('ends the audit before anything is opened when nothing is left', async () => {
    const memory = await open({ runCap: 38_000 })
    const opened = vi.spyOn(world.browser, 'newContext')
    expect(await visit(memory)).toEqual({ judgement: null, memory, setAside: [], leftChanged: [], stop: 'tokens' })
    expect(kit.aiCalls).toEqual([])
    expect(opened).not.toHaveBeenCalled()
  })
})
