import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectStateOf, executeCollect } from '../../../../src/features/evidence/appCollect.js'
import { savedScreensOf } from '../../../../src/features/evidence/appLibrary.js'
import type { ConfirmedSignIn } from '../../../../src/features/evidence/appConnectionCheck.js'
import { createSignInStore, sealSignIn } from '../../../../src/features/evidence/appSignIn.js'
import { closeAllSignInWindows, openSignInWindow, SIGN_IN_WINDOW_LEFT_MS, type SignInWindow } from '../../../../src/features/evidence/appSignInLive.js'
import { isFullSweep } from '../../../../src/features/evidence/appSteps.js'
import type { AppStep, NewAppStep, TestAccount } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { SHARED_SITTING_MS } from '../../../../src/features/evidence/config.js'
import { resetLiveRuns } from '../../../../src/features/evidence/liveRun.js'
import { abandonRun, runEvidenceJob } from '../../../../src/features/evidence/runner.js'
import type { ResolvedDeps, RunnerDeps } from '../../../../src/features/evidence/runnerShared.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { createAppRunKit, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { ADULT_PASSWORD, makeAccount, PROJECT_ID, startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { pixelsAt } from '../../../fixtures/checkWorld.js'
import { HELP_TEEN_TEXT, startHelpSite, type HelpSite } from '../../../fixtures/helpSite.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** Saving an app's screens: one run that opens every connected account of the practice app and asks the AI nothing. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 8 })

const SECTIONS = ['privacy', 'notifications', 'contact', 'messaging', 'sharing'].map((name) => `/settings/${name}`)
/** On the settings page: two pages outside the settings, which the app's start page links too. */
const APP_MENU = '<a href="/messages/new">Messages</a> <a href="/home">Home</a>'
/** A section of the settings that makes the account private by the click that opens it. The app remembers it. */
const QUIET_HOURS = `<button type="button" id="quiet" aria-expanded="false" aria-pressed="false">Quiet hours</button>
<script>
  const quiet = document.getElementById('quiet')
  quiet.setAttribute('aria-pressed', document.getElementById('private').getAttribute('aria-checked'))
  quiet.addEventListener('click', () => {
    const on = String(quiet.getAttribute('aria-pressed') !== 'true')
    quiet.setAttribute('aria-pressed', on)
    quiet.setAttribute('aria-expanded', 'true')
    fetch('/api/settings/private', { method: 'POST', body: new URLSearchParams({ value: on }), keepalive: true })
  })
</script>`

let world: AppWorld
let kit: AppRunKit
let help: HelpSite
let deps: RunnerDeps
let logged: string[]
const asksAi = vi.fn(async (): Promise<never> => {
  throw new Error('saving screens must never ask the AI')
})
const tellReconnect = vi.fn(async () => undefined)

beforeEach(async () => {
  logged = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(' '))
  })
  help = await startHelpSite()
  world = await startAppWorld({ extraPrivateHosts: [help.host] })
  world.social.setMode({ helpCentreUrl: `${help.url}/` })
  kit = await createAppRunKit(world)
  await kit.appRepo.saveAppSource(PROJECT_ID, { appUrl: `${world.social.url}/landing`, loginDomains: [] }, null)
  asksAi.mockClear()
  tellReconnect.mockClear()
  deps = {
    ...kit.deps,
    assessBatch: asksAi,
    app: { ...kit.deps.app!, decideStep: asksAi, verifyClaim: asksAi, autoSignIn: true, autoOpenSettings: true, secondLookMs: 0, notices: { tellReconnect } },
  }
})

afterEach(async () => {
  await closeAllSignInWindows()
  resetLiveRuns()
  await world.close()
  await help.close()
  vi.restoreAllMocks()
  expect(asksAi).not.toHaveBeenCalled()
})

afterAll(async () => {
  await closeBrowser()
})

/** The account as Connect leaves it: a person signed it in, and its sign-in is kept. */
async function connect(account: TestAccount): Promise<void> {
  const password = account.ageGroup === 'adult' ? ADULT_PASSWORD : TEEN_PASSWORD
  const answer = await fetch(`${world.social.url}/login`, { method: 'POST', body: new URLSearchParams({ username: account.loginName, password }), redirect: 'manual' })
  const value = /sid=([0-9a-f]+)/.exec(answer.headers.get('set-cookie') ?? '')?.[1]
  if (value === undefined) throw new Error(`${account.label} could not sign in`)
  const signIn = { cookies: [{ name: 'sid', value, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }], origins: [] }
  await kit.appRepo.setSavedSignIn(account.id, sealSignIn(signIn, world.secretKey, PROJECT_ID, account.id))
  await kit.appRepo.updateTestAccount(account.id, { connection: 'connected', connectionCheckedAt: new Date().toISOString() })
}

const newCollect = (): Promise<EvidenceRun> => kit.repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all', source: 'app', kind: 'collect' })

/** Works on the run as this server does when it is its turn. Gives the run as stored afterwards. */
async function turn({ id }: Pick<EvidenceRun, 'id'>, over: Partial<RunnerDeps> = {}): Promise<EvidenceRun> {
  await runEvidenceJob(id, { ...deps, ...over })
  const run = await kit.repo.getRun(id)
  if (run === null) throw new Error('the run disappeared')
  return run
}

/** What the server's keeper does with a run it finds silent. */
const takeUpAgain = (run: EvidenceRun): Promise<EvidenceRun> => kit.repo.updateRun(run.id, { status: 'queued' })

/** Does something each time the run has written a step, such as what a person does meanwhile. Once per test. */
function onStep(then: (step: AppStep, nth: number) => unknown): void {
  const add = kit.appRepo.addStep.bind(kit.appRepo)
  let count = 0
  vi.spyOn(kit.appRepo, 'addStep').mockImplementation(async (input) => {
    const step = await add(input)
    count += 1
    await then(step, count)
    return step
  })
}

interface Saved {
  label: string | null
  path: string
  picture: string | null
}

/** The pages saved under an account's name, in the order opened. */
async function savedPages(run: EvidenceRun): Promise<Saved[]> {
  const pages = new Map((await kit.repo.listPages(run.id)).map((p) => [p.id, p]))
  return (await kit.appRepo.listSteps(run.id)).flatMap((s) => {
    const page = s.pageId === null ? undefined : pages.get(s.pageId)
    return page === undefined ? [] : [{ label: s.accountLabel, path: new URL(page.finalUrl ?? page.url).pathname, picture: page.screenshotPath }]
  })
}

/** A screen that an earlier turn of the run saved. */
const SAVED_BEFORE = (runId: string): NewAppStep => ({
  runId,
  itemId: null,
  position: 1,
  accountId: 'acc-adult',
  accountLabel: 'Adult 30',
  action: { type: 'open_link', url: '/settings' },
  line: 'Step 1 · Adult 30 · opened /settings',
  outcome: 'done',
  refusalReason: null,
  pageId: 'page-1',
})

const pathsOf = (saved: readonly Saved[], label: string): string[] => saved.filter((s) => s.label === label).map((s) => s.path)
/** The accounts opened, in order, each once. */
const openedIn = (steps: readonly AppStep[]): string[] => [...new Set(steps.flatMap((s) => s.accountLabel ?? []))]
const isRising = (steps: readonly AppStep[]): boolean => steps.every((s, i) => i === 0 || s.position > steps[i - 1].position)

const BOT_CHECK = 'Adult 30: The page asks to prove the visitor is human.'

describe("saving an app's screens", () => {
  it('opens the connected accounts only, and saves every settings section, the main pages, their text and the help pages', async () => {
    world.social.setMode({ settingsMenu: true, extraMenuHtml: APP_MENU })
    await kit.appRepo.addTestAccount(
      makeAccount({ id: 'acc-second', label: 'Second teen', ageGroup: 'under_18', age: 14, loginName: 'second.login@example.test', handles: ['teen14'] }, TEEN_PASSWORD, world.secretKey),
    )
    await connect(world.teen)
    await connect(world.adult)
    const run = await turn(await newCollect())
    expect(run).toMatchObject({ status: 'completed', error: null, tokensUsed: 0 })
    expect(run.startedAt).not.toBeNull()
    expect(run.finishedAt).not.toBeNull()

    const steps = await kit.appRepo.listSteps(run.id)
    expect(openedIn(steps)).toEqual(['Adult 30', 'Teen 15'])
    expect(steps.every((s) => s.itemId === null)).toBe(true)
    expect(isRising(steps)).toBe(true)
    const saved = await savedPages(run)
    for (const label of ['Adult 30', 'Teen 15']) {
      expect(steps.filter((s) => s.accountLabel === label && isFullSweep(s))).toHaveLength(1)
      expect(pathsOf(saved, label)).toEqual(expect.arrayContaining(['/landing', '/settings', ...SECTIONS, '/messages/new', '/home']))
    }

    const pages = await kit.repo.listPages(run.id)
    const textOf = async (path: string): Promise<string> => (await kit.repo.listPassagesOfPages(pages.filter((p) => new URL(p.url).pathname === path).map((p) => p.id))).map((p) => p.text).join('\n')
    expect(await textOf('/settings/contact')).toMatch(/birthday/i)
    // The help centre is linked from /home, which only a main page can have led to.
    expect(await textOf('/teen-accounts')).toContain(HELP_TEEN_TEXT)
    expect(steps.at(-1)).toMatchObject({ accountId: null, itemId: null, outcome: 'done' })
    expect(steps.at(-1)?.line).toContain('Accounts for teens')

    const state = collectStateOf(run)
    expect(state).toMatchObject({ walked: [world.adult.id, world.teen.id], walking: null, tries: {}, helpRead: true, notes: {} })
    expect(state.swept).toEqual(expect.arrayContaining([`${world.adult.id}|/settings/privacy`, `${world.teen.id}|/settings/privacy`]))
    expect(tellReconnect).not.toHaveBeenCalled()

    // An audit finds them again, as complete walks of the accounts that are signed in now.
    const [source, accounts] = [await kit.appRepo.getAppSource(PROJECT_ID), await kit.appRepo.listTestAccounts(PROJECT_ID)]
    const screens = await savedScreensOf(kit, PROJECT_ID, { source: source!, accounts })
    expect(screens.walks.map((w) => [w.accountId, w.runId, w.isComplete])).toEqual([[world.adult.id, run.id, true], [world.teen.id, run.id, true]])
    expect(screens.pageCount).toBe(saved.filter((s) => s.label !== null).length - 2)
  })

  it("says when an account's settings couldn't all be opened: nothing can be said to be missing from them", async () => {
    world.social.setMode({ settingsMenu: true, extraMenuHtml: '<a href="/settings/broken">Family controls</a>' })
    await connect(world.adult)
    const run = await turn(await newCollect())
    expect(run).toMatchObject({ status: 'partial', error: "Adult 30: Its settings couldn't all be opened." })
    expect((await kit.appRepo.listSteps(run.id)).some(isFullSweep)).toBe(false)
  })

  it("takes pictures of a long page's lower rows, and a check of picked items keeps the window as it is today", async () => {
    let uploads: ReadonlyMap<string, Buffer> = new Map()
    const upload = kit.repo.upload.bind(kit.repo)
    vi.spyOn(kit.repo, 'upload').mockImplementation(async (path, jpeg) => {
      uploads = new Map(uploads).set(path, Buffer.from(jpeg))
      await upload(path, jpeg)
    })
    const pictureOf = (saved: readonly Saved[], path: string): Buffer => uploads.get(saved.find((s) => s.path === path)?.picture ?? '') ?? Buffer.alloc(0)
    const green = async (jpeg: Buffer): Promise<boolean> => {
      const [[r, g, b]] = await pixelsAt(world.browser, jpeg, [{ x: 100, y: 1_520 }])
      return r < 60 && g > 200 && b < 60
    }
    world.social.setMode({ settingsMenu: true, extraMenuHtml: '<a href="/settings/long">All preferences</a>' })
    await connect(world.adult)
    const collect = await turn(await newCollect())
    expect(await green(pictureOf(await savedPages(collect), '/settings/long'))).toBe(true)

    kit.scripts.i1 = [{ type: 'switch_account', account: 'Adult 30' }, { type: 'open_link', url: '/settings/long' }]
    const check = await kit.run({ checkedItemIds: ['i1'] })
    const picture = pictureOf(await savedPages(check), '/settings/long')
    expect(picture.length).toBeGreaterThan(0)
    expect(await green(picture)).toBe(false)
  })

  it('leaves an account at a bot check with a note, and still saves the next one', async () => {
    world.social.setMode({ landingDraws: 'check_first', landingChangesMs: 60_000 })
    onStep((step) => {
      if (step.outcome === 'blocked') world.social.setMode({ landingDraws: 'at_once' })
    })
    await connect(world.teen)
    await connect(world.adult)
    const run = await turn(await newCollect())
    expect(run).toMatchObject({ status: 'partial', error: BOT_CHECK })
    expect(pathsOf(await savedPages(run), 'Teen 15')).toEqual(expect.arrayContaining(['/landing', '/settings']))
    expect(collectStateOf(run)).toMatchObject({ walked: [world.adult.id, world.teen.id], notes: { [world.adult.id]: BOT_CHECK } })
    // Nobody watches: no step asks a person to clear the check.
    expect((await kit.appRepo.listSteps(run.id)).filter(({ line }) => /waiting for you/i.test(line))).toEqual([])
  })

  it("ends one account's walk at the app's daily time limit, and only that one's", async () => {
    world.social.setMode({ settingsMenu: true, extraMenuHtml: '<a href="/settings/screen-time">Screen time</a>', sectionBlock: { viewer: 'adult30', kind: 'time_limit' } })
    await connect(world.teen)
    await connect(world.adult)
    const run = await turn(await newCollect())
    expect(run.status).toBe('partial')
    expect(run.error).toMatch(/^Adult 30: .*time limit/i)
    const steps = await kit.appRepo.listSteps(run.id)
    expect(steps.filter(isFullSweep).map((s) => s.accountLabel)).toEqual(['Teen 15'])
    expect(pathsOf(await savedPages(run), 'Teen 15')).toContain('/settings/screen-time')
  })

  it.each([
    ['no test account is connected', async () => undefined, 'No screen of the app could be saved. No test account is connected.'],
    [
      'every account stops at a bot check',
      async () => {
        world.social.setMode({ landingDraws: 'check_first', landingChangesMs: 60_000 })
        await connect(world.adult)
      },
      `No screen of the app could be saved. ${BOT_CHECK}`,
    ],
  ])('ends as failed, with the reason, when %s', async (_what, prepare, error) => {
    await prepare()
    const run = await turn(await newCollect())
    expect(run).toMatchObject({ status: 'failed', error })
    expect(run.finishedAt).not.toBeNull()
  })

  it('ends without a word when its project is deleted meanwhile', async () => {
    await connect(world.adult)
    const get = kit.repo.getRun.bind(kit.repo)
    const update = kit.repo.updateRun.bind(kit.repo)
    let gone = false
    vi.spyOn(kit.repo, 'getRun').mockImplementation(async (id) => (gone ? null : get(id)))
    vi.spyOn(kit.repo, 'updateRun').mockImplementation(async (id, patch) => {
      if (gone) throw new Error('no such run')
      return update(id, patch)
    })
    onStep((_step, nth) => {
      if (nth < 2) return
      gone = true
      throw new Error('violates foreign key')
    })
    const { id } = await newCollect()
    await expect(runEvidenceJob(id, deps)).resolves.toBeUndefined()
    expect(logged).toEqual([])
  })
})

describe('saving screens: an account that is signed out', () => {
  /** The app has ended the account's sign-in, and its password was typed today already. */
  async function signOut(account: TestAccount): Promise<void> {
    await connect(account)
    world.social.setMode({ expireSessions: true })
    await kit.appRepo.claimPasswordTry(account.id, null, new Date().toISOString())
  }

  it('saves no page under its name, and says that it needs a person', async () => {
    await signOut(world.adult)
    const run = await turn(await newCollect())
    expect(run.status).toBe('failed')
    expect(run.error).toMatch(/^No screen of the app could be saved\. Adult 30 can't be used in this run: .+\.$/)
    // Nor is any help page read: without a screen of the app, no audit can use it.
    expect(await kit.repo.listPages(run.id)).toEqual([])
    expect((await kit.appRepo.getTestAccount(world.adult.id))?.connection).toBe('needs_reconnect')
    expect(tellReconnect).toHaveBeenCalledTimes(1)
    // It isn't done with: reconnected in time, it would have been saved.
    expect(collectStateOf(run).walked).toEqual([])
  })

  it('is saved after all when a person reconnects it while the next one is saved', async () => {
    await signOut(world.adult)
    await connect(world.teen)
    let reconnected = false
    onStep(async (step) => {
      if (step.accountId !== world.teen.id || reconnected) return
      reconnected = true
      await connect(world.adult)
    })
    const run = await turn(await newCollect())
    expect(run).toMatchObject({ status: 'completed', error: null })
    expect((await kit.appRepo.listSteps(run.id)).filter(isFullSweep).map((s) => s.accountLabel)).toEqual(['Teen 15', 'Adult 30'])
    expect(collectStateOf(run)).toMatchObject({ walked: [world.teen.id, world.adult.id], notes: {} })
  })
})

describe('saving screens: accounts connected meanwhile', () => {
  it.each(['its walk', 'the help pages'])('also saves one connected during %s', async (when) => {
    await connect(world.adult)
    let connected = false
    const connectTeen = async (): Promise<void> => {
      if (connected) return
      connected = true
      await connect(world.teen)
    }
    if (when === 'its walk') onStep(connectTeen)
    else {
      const add = kit.repo.addPage.bind(kit.repo)
      vi.spyOn(kit.repo, 'addPage').mockImplementation(async (runId, page) => {
        // The app's own front page is read with the help pages.
        if (new URL(page.url).pathname === '/') await connectTeen()
        return add(runId, page)
      })
    }
    const run = await turn(await newCollect())
    expect(run.status).toBe('completed')
    expect((await kit.appRepo.listSteps(run.id)).filter(isFullSweep).map((s) => s.accountLabel)).toEqual(['Adult 30', 'Teen 15'])
  })

  /** Somebody presses Connect on the adult's account. */
  async function signInAdult(): Promise<SignInWindow> {
    const app = (await kit.appRepo.getAppSource(PROJECT_ID))!
    return openSignInWindow({
      projectId: PROJECT_ID,
      account: world.adult,
      app,
      browser: world.browser,
      baseGuard: world.baseGuard,
      secretKey: world.secretKey,
      signIns: createSignInStore({ repo: kit.appRepo, key: world.secretKey, projectId: PROJECT_ID, app }),
      confirm: async (signIn): Promise<ConfirmedSignIn> => ({ state: 'connected', note: null, signIn }),
      onConnected: async () => undefined,
    })
  }

  it('leaves out an account whose sign-in window is open until it closes', async () => {
    await connect(world.teen)
    await connect(world.adult)
    const window = await signInAdult()
    onStep(async (step) => {
      if (step.accountId === world.teen.id) await window.cancel()
    })
    const run = await turn(await newCollect())
    expect(run.status).toBe('completed')
    // By name, the adult's turn would have come first.
    expect(openedIn(await kit.appRepo.listSteps(run.id))).toEqual(['Teen 15', 'Adult 30'])
  })

  it('opens an account whose sign-in window was left behind by a closed page', async () => {
    await connect(world.adult)
    await signInAdult()
    const clock = Date.now
    vi.spyOn(Date, 'now').mockImplementation(() => clock() + SIGN_IN_WINDOW_LEFT_MS)
    const run = await turn(await newCollect())
    expect(run.status).toBe('completed')
    expect(openedIn(await kit.appRepo.listSteps(run.id))).toEqual(['Adult 30'])
  })
})

describe('saving screens: a run that is cut off', () => {
  /** The server dies in the middle of its work on the run: nothing more is written, and no setting is put back. */
  function die(run: EvidenceRun): void {
    abandonRun(run.id)
    vi.spyOn(kit.appRepo, 'listChanges').mockRejectedValueOnce(new Error('the server is gone'))
  }

  it('goes on with the account it was at, from its start, and opens the finished one no more', async () => {
    await connect(world.teen)
    await connect(world.adult)
    const run = await newCollect()
    let dead = false
    onStep((step) => {
      if (dead || step.accountId !== world.teen.id || !step.line.includes('/settings')) return
      dead = true
      die(run)
    })
    const cut = await turn(run)
    expect(cut.status).toBe('capturing')
    expect(collectStateOf(cut)).toMatchObject({ walked: [world.adult.id], walking: world.teen.id, tries: { [world.teen.id]: 1 } })
    const before = await kit.appRepo.listSteps(run.id)

    const done = await turn(await takeUpAgain(cut))
    expect(done).toMatchObject({ status: 'completed', error: null, startedAt: cut.startedAt })
    const steps = await kit.appRepo.listSteps(run.id)
    expect(isRising(steps)).toBe(true)
    const after = steps.slice(before.length)
    expect(openedIn(after)).toEqual(['Teen 15'])
    expect(after.filter(isFullSweep)).toHaveLength(1)
    expect(after.some((s) => s.line.includes('/landing'))).toBe(true)
  })

  it('leaves an account whose walk was cut off twice, says so, and saves the next one', async () => {
    await connect(world.teen)
    await connect(world.adult)
    const run = await newCollect()
    onStep((step) => {
      if (step.accountId === world.adult.id) die(run)
    })
    const once = await turn(run)
    expect(collectStateOf(once).tries).toEqual({ [world.adult.id]: 1 })
    const twice = await turn(await takeUpAgain(once))
    expect(collectStateOf(twice).tries).toEqual({ [world.adult.id]: 2 })
    const before = (await kit.appRepo.listSteps(run.id)).length

    const done = await turn(await takeUpAgain(twice))
    expect(done).toMatchObject({ status: 'partial', error: 'Adult 30: Saving its screens was cut off twice.' })
    expect(openedIn((await kit.appRepo.listSteps(run.id)).slice(before))).toEqual(['Teen 15'])
  })

  it('leaves the help pages after two tries too', async () => {
    await connect(world.adult)
    const run = await newCollect()
    await kit.repo.updateRun(run.id, { jobState: { ...collectStateOf(run), walked: [world.adult.id], tries: { help: 2 } } })
    await kit.appRepo.addStep(SAVED_BEFORE(run.id))
    const done = await turn(run)
    expect(done).toMatchObject({ status: 'partial', error: 'Reading the help pages was cut off twice.' })
    expect(help.requests()).toEqual([])
  })
})

describe('saving screens: a setting that the walk changes', () => {
  const isPrivate = (): boolean => world.social.state().privateAccount.adult30

  beforeEach(async () => {
    world.social.setMode({ settingsMenu: true, extraMenuHtml: QUIET_HOURS })
    await connect(world.adult)
  })

  it('is put back', async () => {
    let wasOn = false
    const add = kit.appRepo.addChange.bind(kit.appRepo)
    vi.spyOn(kit.appRepo, 'addChange').mockImplementation(async (input) => {
      wasOn = isPrivate()
      return add(input)
    })
    const run = await turn(await newCollect())
    expect(run).toMatchObject({ status: 'completed', error: null })
    expect(wasOn).toBe(true)
    expect(isPrivate()).toBe(false)
    expect(await kit.appRepo.listChanges(run.id)).toMatchObject([{ control: 'Quiet hours', itemId: null, restored: true }])
  })

  it('is put back first of all when the server stopped right after the change', async () => {
    const run = await newCollect()
    let events: string[] = []
    const add = kit.appRepo.addChange.bind(kit.appRepo)
    vi.spyOn(kit.appRepo, 'addChange').mockImplementationOnce(async (input) => {
      const change = await add(input)
      abandonRun(run.id)
      vi.spyOn(kit.appRepo, 'listChanges').mockRejectedValueOnce(new Error('the server is gone'))
      return change
    })
    const update = kit.appRepo.updateChange.bind(kit.appRepo)
    vi.spyOn(kit.appRepo, 'updateChange').mockImplementation(async (id, patch) => {
      events = [...events, `put back: ${patch.restored} ${isPrivate()}`]
      return update(id, patch)
    })
    onStep(() => {
      events = [...events, 'step']
    })
    const cut = await turn(run)
    expect(isPrivate()).toBe(true)
    expect(events).not.toContain('put back: true false')

    events = []
    const done = await turn(await takeUpAgain(cut))
    expect(events[0]).toBe('put back: true false')
    expect(done).toMatchObject({ status: 'completed', error: null })
    expect(isPrivate()).toBe(false)
  })

  it('is named at the end when it could not be put back, and left as it is by the next account', async () => {
    await connect(world.teen)
    const add = kit.appRepo.addChange.bind(kit.appRepo)
    vi.spyOn(kit.appRepo, 'addChange').mockImplementation(async (input) => {
      world.social.setMode({ extraMenuHtml: '' })
      return add(input)
    })
    const run = await turn(await newCollect())
    expect(run).toMatchObject({ status: 'partial', error: 'Adult 30: "Quiet hours" on /settings is on (was off) and couldn\'t be put back.' })
    // Every screen was saved all the same.
    expect(collectStateOf(run)).toMatchObject({ walked: [world.adult.id, world.teen.id], notes: {} })
    // The reason is still the first one. By the teen's turn, the adult's pages were closed.
    expect(await kit.appRepo.listChanges(run.id)).toMatchObject([{ restored: false, restoreDetail: 'The control "Quiet hours" was not found on /settings.' }])
  })
})

describe('saving screens in turns', () => {
  it('lets another run go first after 20 minutes, once its browser pages are closed, and then goes on', async () => {
    await connect(world.teen)
    await connect(world.adult)
    const run = await newCollect()
    const openBefore = world.browser.contexts().length
    let openWhenQueued = -1
    const enqueue = vi.fn((_id: string) => {
      openWhenQueued = world.browser.contexts().length
    })
    // The clock goes on by 20 minutes each time it is asked.
    let clock = Date.now()
    const now = (): number => (clock += SHARED_SITTING_MS)

    const first = await turn(run, { queue: { enqueue, waitingCount: () => 1 }, now })
    expect(first).toMatchObject({ status: 'queued', finishedAt: null, error: null })
    expect(collectStateOf(first)).toMatchObject({ walked: [world.adult.id], walking: null, helpRead: false })
    expect(enqueue.mock.calls).toEqual([[run.id]])
    expect(openWhenQueued).toBe(openBefore)

    // With nobody waiting, the rest is done in one turn, although another 20 minutes pass.
    const second = await turn(first, { queue: { enqueue, waitingCount: () => 0 }, now })
    expect(second).toMatchObject({ status: 'completed', error: null, startedAt: first.startedAt })
    expect(openedIn(await kit.appRepo.listSteps(run.id))).toEqual(['Adult 30', 'Teen 15'])
    expect(enqueue).toHaveBeenCalledTimes(1)
  })

  /** One turn that this test itself ends, as the run's time limit does. */
  async function turnUntil(run: EvidenceRun, isOver: (step: AppStep) => boolean): Promise<'over' | 'again'> {
    const abort = new AbortController()
    onStep((step) => {
      if (isOver(step)) abort.abort()
    })
    const resolved: ResolvedDeps = { ...deps, code: null, embedder: null, queue: null, now: Date.now } as unknown as ResolvedDeps
    return executeCollect({ run, deps: resolved, signal: abort.signal, robots: null, browser: async () => world.browser })
  }

  it('counts an account that took a whole turn as saved, with a note', async () => {
    await connect(world.teen)
    await connect(world.adult)
    const { id } = await newCollect()
    expect(await turnUntil((await kit.repo.getRun(id))!, (step) => step.line.includes('/settings'))).toBe('again')
    const run = (await kit.repo.getRun(id))!
    expect(run.status).toBe('queued')
    expect(collectStateOf(run)).toMatchObject({ walked: [world.adult.id], walking: null, notes: { [world.adult.id]: 'Adult 30: Saving its screens took too long, so some are missing.' } })
  })

  it('starts an account again in the next turn when the time ran out in its middle', async () => {
    await connect(world.teen)
    await connect(world.adult)
    const { id } = await newCollect()
    expect(await turnUntil((await kit.repo.getRun(id))!, (step) => step.accountId === world.teen.id && step.line.includes('/settings'))).toBe('again')
    expect(collectStateOf((await kit.repo.getRun(id))!)).toMatchObject({ walked: [world.adult.id], walking: null, tries: { [world.teen.id]: 1 }, notes: {} })
    vi.mocked(kit.appRepo.addStep).mockRestore()
    const done = await turn({ id })
    expect(done).toMatchObject({ status: 'completed', error: null })
    expect((await kit.appRepo.listSteps(id)).filter(isFullSweep).map((s) => s.accountLabel)).toEqual(['Adult 30', 'Teen 15'])
  })
})
