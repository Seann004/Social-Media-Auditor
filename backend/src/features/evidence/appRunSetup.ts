/**
 * What every run that opens the app shares: the app with its accounts in a session pool, one check in it with the help
 * pages it leads to, and putting back what a check changed.
 */
import { decideStep as groqDecideStep } from './appAgent.js'
import { leftChangedLine, runCheck, type CheckDeps, type CheckInput, type CheckOutcome } from './appCheck.js'
import { createPasswordGate } from './appConnection.js'
import { createVisitorPage } from './appConnectionCheck.js'
import type { HelpLink } from './appHelpLinks.js'
import { logServerMemory } from './serverMemory.js'
import { helpPagesOfRuns, readHelpPages, type HelpPages, type HelpReadResult } from './appHelpPages.js'
import { searchHelp } from './appHelpSearch.js'
import type { AppRepository } from './appRepository.js'
import { restoreChanges } from './appRestore.js'
import type { SafetyContext } from './appSafety.js'
import { createSessionPool, type AppSessionPool } from './appSession.js'
import { setupProjectOf, whyNobodyCanBeUsed, type ProjectSetup } from './appSharedSetup.js'
import { createSignInStore } from './appSignIn.js'
import { recordStep, SYSTEM_STEP } from './appSteps.js'
import type { AgentAccount, AppChange, AppSource, AppStep, TestAccount } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { isOwnChrome } from './browser.js'
import { APP_BLOCK_POLL_MS, APP_BLOCK_WAIT_MS, APP_RESTORE_GRACE_MS, SIGN_IN_WAIT_MS, UNWATCHED_BLOCK_WAIT_MS } from './config.js'
import { registerLiveRun, removeLiveRun } from './liveRun.js'
import { agentAccountOf } from './loginKind.js'
import type { TokenMeter } from './runnerAssess.js'
import { logRunProblem, RunFailure, updateRun, type AppRunnerDeps, type RunCtx } from './runnerShared.js'
import type { PageSummary } from './types.js'

const NOT_CONFIGURED = "Checking inside the app isn't configured on this server."
export const SETUP_REMOVED = 'The app address or test accounts were removed before the run started.'
export const NEEDS_RECONNECTING = 'it needs reconnecting'
const HELP_READ = 'read the help pages the app links to'

/** What a run checks with: the app, its accounts and an open session pool. */
export interface CheckSetup {
  appRepo: AppRepository
  checkDeps: CheckDeps
  source: AppSource
  agents: AgentAccount[]
  /** The accounts that were signed in when they were last looked at, by id. */
  connected: ReadonlySet<string>
  pool: AppSessionPool
  /** Ends the sessions: when a restore's grace runs out after the run timeout. */
  endSessions: () => void
  restoreGraceMs: number
  platform: string
  meter: TokenMeter
  /** The run's token cap: it grows with the number of checked items (runTokenCap). */
  runCap: number
  /** The run's checked items: a help page deeper than the one the app links is read when its address matches them. */
  items: AssessItem[]
  /** The check moved to another account's session: the live view shows that one. */
  onAccount: (accountId: string) => void
}

/** The help addresses this run has read from, and how many more help pages it may read. */
export interface HelpState {
  read: ReadonlySet<string>
  /** Help pages that earlier runs saved a short while ago: they aren't read again. */
  saved?: ReadonlySet<string>
  pagesLeft: number
}

/**
 * A bot check is waited out so a person can clear it: in the auditor's own Chrome window, or in website runs through
 * the live view in the run panel. SafetyAudit never clears it itself.
 */
export function blockWaitSetting(): CheckDeps['blockWait'] {
  return { maxMs: APP_BLOCK_WAIT_MS, pollMs: APP_BLOCK_POLL_MS, where: isOwnChrome() ? 'own_chrome' : 'live_view' }
}

export function configuredApp(ctx: RunCtx): AppRunnerDeps {
  if (ctx.deps.app === null) throw new RunFailure(NOT_CONFIGURED)
  return ctx.deps.app
}

/** The app address and accounts the run uses, which another project may hold. */
export const setupOf = (ctx: RunCtx, appRepo: AppRepository): Promise<ProjectSetup | null> => setupProjectOf({ appRepo, audit: ctx.deps.audit }, ctx.run.projectId)

async function loadAppSetup(ctx: RunCtx, appRepo: AppRepository): Promise<ProjectSetup> {
  const setup = await setupOf(ctx, appRepo)
  if (setup === null) throw new RunFailure(SETUP_REMOVED)
  const why = whyNobodyCanBeUsed(setup)
  if (why !== null) throw new RunFailure(why)
  return setup
}

function abortedOf(signal: AbortSignal): Promise<null> {
  if (signal.aborted) return Promise.resolve(null)
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }))
}

export interface OpenSetupInput {
  platform: string
  /** The checklist items the run checks. */
  items: AssessItem[]
  runCap: number
  meter: TokenMeter
  /** How tall the browser window is, in pixels. Default: the browser's own size. */
  windowHeight?: number
}

const NOT_CONNECTED = "it isn't connected"

/** Opens the app for a run: its accounts in a session pool, each session loaded on first use. End it with closeCheckSetup. */
export async function openCheckSetup(ctx: RunCtx, { platform, items, runCap, meter, windowHeight }: OpenSetupInput): Promise<CheckSetup> {
  const app = configuredApp(ctx)
  const secretKey = app.secretKey
  if (secretKey === null) throw new RunFailure(NOT_CONFIGURED)
  const { source, accounts } = await loadAppSetup(ctx, app.appRepo)
  const browser = await ctx.browser()
  // The sessions outlive the run's timeout, so that its changes can still be put back (ruling A22).
  // They end when a restore's grace runs out, and in any case when the pool is closed.
  const sessions = new AbortController()
  // Each account keeps its own sealed sign-in between runs, so an app that asks a new device for a code asks once. It is
  // sealed for the project holding the account, whichever project the run belongs to.
  const signIns = createSignInStore({ repo: app.appRepo, key: secretKey, projectId: source.projectId, app: source })
  const pool = createSessionPool({ browser, baseGuard: ctx.deps.guard, app: source, accounts, secretKey, signal: sessions.signal, aborted: abortedOf(sessions.signal), signIns, windowHeight })
  for (const account of accounts.filter((a) => a.connection === 'needs_reconnect')) pool.markUnusable(account.id, NEEDS_RECONNECTING)
  // Signing one in during the run takes minutes and often fails: it is only tried when no account is connected.
  const hasConnected = accounts.some((a) => a.connection === 'connected')
  for (const account of accounts.filter((a) => hasConnected && a.connection === 'not_connected')) pool.markUnusable(account.id, NOT_CONNECTED)
  // One gate for the whole run: a password typed in one item isn't typed again in the next.
  const passwordGate = createPasswordGate({ appRepo: app.appRepo, onNeedsPerson: async (account, why, at) => app.notices?.tellReconnect?.(account, why, at) })
  // One visitors' page for the whole run too. Opened only when an account's page offers to log in.
  const visitorPage = createVisitorPage({ browser, baseGuard: ctx.deps.guard, app: source, account: accounts[0], secretKey, signal: sessions.signal, aborted: abortedOf(sessions.signal), secondLookMs: app.secondLookMs })
  const { repo, screenshots, apiKey, model } = ctx.deps
  // The live view: anyone on the project can watch the session in use, and clear a bot check while the run waits.
  let liveAccountId: string | null = null
  registerLiveRun({
    runId: ctx.run.id,
    projectId: ctx.run.projectId,
    session: () => {
      const current = liveAccountId === null ? null : pool.get(liveAccountId)
      return current === null ? null : { page: () => current.page, livePicture: () => current.livePicture() }
    },
    allowProviders: (on) => pool.allowCaptchaProviders(on),
  })
  return {
    appRepo: app.appRepo,
    checkDeps: { repo, screenshots, appRepo: app.appRepo, decideStep: app.decideStep ?? groqDecideStep, apiKey, model, autoSignIn: app.autoSignIn ?? true, autoOpenSettings: app.autoOpenSettings ?? true, blockWait: app.blockWait ?? blockWaitSetting(), passwordGate, signInWaitMs: app.signInWaitMs ?? SIGN_IN_WAIT_MS, visitorPage, secondLookMs: app.secondLookMs, searchHelp: (text, startUrls) => searchHelp(ctx, { text, startUrls }) },
    source,
    agents: accounts.map(agentAccountOf),
    connected: new Set(accounts.filter((a) => a.connection === 'connected').map((a) => a.id)),
    pool,
    endSessions: () => sessions.abort(),
    restoreGraceMs: app.restoreGraceMs ?? APP_RESTORE_GRACE_MS,
    platform,
    meter,
    runCap,
    items,
    onAccount: (accountId) => {
      liveAccountId = accountId
    },
  }
}

/** The set-up as a run uses it that nobody watches: at a bot check no person is waited for, only one that clears by itself. */
export function withNobodyWaiting(setup: CheckSetup): CheckSetup {
  const { blockWait } = setup.checkDeps
  const waits = blockWait && { ...blockWait, maxMs: Math.min(blockWait.maxMs, UNWATCHED_BLOCK_WAIT_MS), where: 'nobody' as const }
  return { ...setup, checkDeps: { ...setup.checkDeps, blockWait: waits } }
}

/** Ends the live view, saves the sign-ins and closes every session. Never throws. */
export async function closeCheckSetup(ctx: RunCtx, setup: CheckSetup): Promise<void> {
  removeLiveRun(ctx.run.id)
  try {
    await setup.pool.closeAll()
  } catch (err) {
    logRunProblem(ctx, 'Could not close the app sessions', err)
  }
}

export interface InAppInput extends Pick<CheckInput, 'firstPosition' | 'onView' | 'mustBeSignedIn' | 'pagesAfterWalk' | 'looksAtDataRights' | 'seenAreJudged' | 'isClaimed'> {
  /** Null: the settings walk alone, which belongs to no checklist item. No help page is read after it. */
  item: AssessItem | null
  /** Changes earlier checks could not put back. */
  leftChanged: AppChange[]
  /** What the run read of the app's help so far. Null: the help pages this check's pages link to aren't read. */
  help: HelpState | null
  /** The run memory, one line per screen (seenScreenLines). */
  seenScreens: string[]
  /** The settings sections opened so far, per account: the sweep goes on from there. */
  sweptSettings: ReadonlySet<string>
  /** Whether SafetyAudit opens every settings section of each account before the AI's first step. */
  tour: boolean
  /** At this meter reading the check ends as when out of steps. */
  itemTokenLimit?: number
}

/** Saves the sign-ins and closes the app's pages until they are needed again, which frees the most memory a run can. Never throws. */
export async function restApp(ctx: RunCtx, { pool }: Pick<CheckSetup, 'pool'>): Promise<void> {
  await logServerMemory(ctx.run.id, 'with the app open')
  await pool.rest()
  await logServerMemory(ctx.run.id, 'with the app closed')
}

/** One check inside the app, then the help pages its pages linked to. A check that was stopped reads none. */
export async function checkInApp(ctx: RunCtx, setup: CheckSetup, input: InAppInput): Promise<{ outcome: CheckOutcome; steps: AppStep[]; help: HelpState | null }> {
  const { item, help } = input
  const outcome = await runCheck(
    {
      run: { id: ctx.run.id, projectId: ctx.run.projectId },
      item,
      platform: setup.platform,
      accounts: setup.agents,
      app: setup.source,
      pool: setup.pool,
      leftChanged: input.leftChanged,
      meter: setup.meter,
      signal: ctx.signal,
      onStep: async (position) => {
        // With what was spent so far: a run that goes on after a restart counts on from there.
        await updateRun(ctx, { currentStep: position, tokensUsed: setup.meter.used() })
      },
      connected: setup.connected,
      seenScreens: input.seenScreens,
      seenAreJudged: input.seenAreJudged,
      isClaimed: input.isClaimed,
      sweptSettings: input.sweptSettings,
      onAccount: setup.onAccount,
      tour: input.tour,
      firstPosition: input.firstPosition,
      onView: input.onView,
      mustBeSignedIn: input.mustBeSignedIn,
      pagesAfterWalk: input.pagesAfterWalk,
      looksAtDataRights: input.looksAtDataRights,
    },
    { ...setup.checkDeps, tokenCap: setup.runCap, itemTokenLimit: input.itemTokenLimit },
  )
  if (outcome.stop !== null || help === null || item === null) return { outcome, steps: outcome.steps, help }
  const read = await readHelpAfter(ctx, setup, item, outcome, help)
  return { outcome, steps: read.steps, help: read.help }
}

/**
 * Reads the help pages the check's pages linked to and this run has not read yet, and records what was read as a SafetyAudit
 * step of the item, after its own steps. Gives the item's steps with that step, and what is left of the run's help reading.
 */
async function readHelpAfter(ctx: RunCtx, setup: CheckSetup, item: AssessItem, outcome: { steps: AppStep[]; helpLinks: HelpLink[] }, help: HelpState) {
  const reading = await readHelpPages(ctx, { links: outcome.helpLinks, appUrl: setup.source.appUrl, items: setup.items, alreadyRead: help.read, saved: help.saved, pagesLeft: help.pagesLeft, before: () => restApp(ctx, setup) })
  const next: HelpState = { ...help, read: new Set([...help.read, ...reading.started, ...reading.read]), pagesLeft: help.pagesLeft - reading.visited }
  const step = await recordHelpRead(ctx, setup.appRepo, reading, { itemId: item.id, position: outcome.steps.length + 1 })
  return { steps: step === null ? outcome.steps : [...outcome.steps, step], help: next }
}

/** Records which help pages were read, as a step of SafetyAudit's own. None read: no step. */
export async function recordHelpRead(ctx: RunCtx, appRepo: AppRepository, reading: HelpReadResult, at: { itemId: string | null; position: number }): Promise<AppStep | null> {
  if (reading.pages.length === 0) return null
  const detail = reading.pages.map((p) => (p.title ? `"${p.title}" (${p.url})` : p.url)).join(', ')
  return recordStep(
    { run: { id: ctx.run.id, projectId: ctx.run.projectId }, itemId: at.itemId, repo: ctx.deps.repo, screenshots: ctx.deps.screenshots, appRepo },
    { position: at.position, account: null, action: SYSTEM_STEP, outcome: 'done', detail, refusalReason: null, view: null, screenshot: null, description: HELP_READ },
  )
}

/**
 * The signal a restore runs under (ruling A22): it aborts `graceMs` after the run's own signal has
 * aborted, counted from the later of the run's timeout and the start of the restore.
 */
function restoreDeadline(runSignal: AbortSignal, graceMs: number, onExpired: () => void): { signal: AbortSignal; stop(): void } {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const start = () => {
    timer = setTimeout(() => {
      controller.abort()
      onExpired()
    }, graceMs)
  }
  if (runSignal.aborted) start()
  else runSignal.addEventListener('abort', start, { once: true })
  return {
    signal: controller.signal,
    stop: () => {
      runSignal.removeEventListener('abort', start)
      clearTimeout(timer)
    },
  }
}

/**
 * Puts back what this item's check changed, or with null everything the run changed (`accountId`: on that account only), read
 * afresh so that a check that threw is covered too. Returns what stays changed. Never throws.
 */
export async function putBack(ctx: RunCtx, setup: CheckSetup, itemId: string | null, accountId?: string): Promise<AppChange[]> {
  return putBackThese(ctx, setup, async () => {
    try {
      const unrestored = await setup.appRepo.listChanges(ctx.run.id, { itemId: itemId ?? undefined, unrestoredOnly: true })
      return accountId === undefined ? unrestored : unrestored.filter((c) => c.accountId === accountId)
    } catch (err) {
      logRunProblem(ctx, `Could not read the changes of ${itemId === null ? 'the run' : `item ${itemId}`}, so they were not put back`, err)
      return []
    }
  })
}

/** Puts these changes back. Gives those that stay. Reading what they are counts towards the time it may take. */
async function putBackThese(ctx: RunCtx, setup: CheckSetup, read: () => Promise<AppChange[]>): Promise<AppChange[]> {
  const deadline = restoreDeadline(ctx.signal, setup.restoreGraceMs, setup.endSessions)
  try {
    const changes = await read()
    if (changes.length === 0) return []
    const safety: SafetyContext = { accounts: setup.agents, currentAccount: null, appUrl: setup.source.appUrl, loginDomains: setup.source.loginDomains }
    const results = await restoreChanges(setup.pool, changes, setup.appRepo, deadline.signal, safety)
    return results.filter((c) => !c.restored)
  } finally {
    deadline.stop()
  }
}

/**
 * What earlier runs couldn't put back on the accounts that are kept untouched: their settings stand for the app's defaults.
 * Another account's may have been set by somebody since, so they stay.
 */
export async function leftByEarlierRuns(ctx: RunCtx, appRepo: AppRepository, accounts: readonly Pick<TestAccount, 'id' | 'untouched'>[]): Promise<AppChange[]> {
  try {
    return await appRepo.listLeftChanged(accounts.filter((a) => a.untouched).map((a) => a.id))
  } catch (err) {
    logRunProblem(ctx, 'Could not read what earlier runs left changed, so it was not put back', err)
    return []
  }
}

/** Puts back what an earlier turn or run left changed on these accounts. On one that can't be opened it stays changed. */
export async function putBackLeftOver(ctx: RunCtx, left: readonly AppChange[], accounts: readonly Pick<TestAccount, 'id' | 'label'>[], openApp: () => Promise<CheckSetup>): Promise<void> {
  const changed = accounts.filter((a) => left.some((c) => c.accountId === a.id))
  if (changed.length === 0) return
  const setup = await openApp()
  for (const { id, label } of changed) {
    try {
      await setup.pool.open(id)
    } catch (err) {
      logRunProblem(ctx, `Could not open ${label} to put its settings back`, err)
    }
  }
  await putBackThese(ctx, setup, async () => left.filter((c) => changed.some((a) => a.id === c.accountId)))
}

/** The settings that the run changed and couldn't put back, a sentence each. */
export async function leftChangedOf(ctx: RunCtx, appRepo: AppRepository): Promise<string[]> {
  const left = await appRepo.listChanges(ctx.run.id, { unrestoredOnly: true })
  return left.map((change) => `${leftChangedLine(change)} and couldn't be put back.`)
}

/**
 * The help pages for the judge: those these app runs read themselves (by default the one whose steps are judged), and those the
 * auditor listed. A failure to load them is logged, and the items are judged without them.
 */
export async function helpPagesOf(ctx: RunCtx, appRepo: AppRepository, runIds: readonly string[] = [ctx.run.capturedInRunId]): Promise<HelpPages | undefined> {
  try {
    return await helpPagesOfRuns(ctx.deps.repo, appRepo, ctx.run.projectId, runIds)
  } catch (err) {
    logRunProblem(ctx, 'Could not read the help pages, so the items are judged from the app steps only', err)
    return undefined
  }
}

/** The pages of the given steps, without their text, for close-ups. Without them, the card shows the step screenshots. */
export async function pagesOf(ctx: RunCtx, steps: readonly AppStep[]): Promise<Map<string, PageSummary>> {
  const wanted = steps.flatMap((s) => s.pageId ?? [])
  if (wanted.length === 0) return new Map()
  try {
    return new Map((await ctx.deps.repo.getPageSummaries(wanted)).map((p) => [p.id, p]))
  } catch (err) {
    logRunProblem(ctx, 'Could not read the pages of the steps', err)
    return new Map()
  }
}

/**
 * The run memory as the explorer reads it: one line per screen earlier items saved ("account | title | address"), each
 * screen once, in the order first seen.
 */
export function seenScreenLines(steps: readonly AppStep[], pages: ReadonlyMap<string, PageSummary>): string[] {
  const lines = steps.flatMap((s) => {
    const page = s.pageId === null ? undefined : pages.get(s.pageId)
    if (page === undefined) return []
    return [`${s.accountLabel ?? 'no account'} | ${page.title ?? ''} | ${page.finalUrl ?? page.url}`]
  })
  return [...new Set(lines)]
}

/**
 * The steps of one item that go into the run memory: none of an account the item changed a setting on, since its pages may
 * show a state that was put back afterwards. Untouched accounts are never changed, so their pages always stay.
 */
export function memoryStepsOf(steps: readonly AppStep[], changedAccountIds: ReadonlySet<string>): AppStep[] {
  return steps.filter((s) => s.accountId === null || !changedAccountIds.has(s.accountId))
}

/** The accounts an item changed anything on. A failure to read the changes keeps none of the item's account pages. */
export async function changedAccountsOf(ctx: RunCtx, setup: Pick<CheckSetup, 'appRepo'>, itemId: string, steps: readonly AppStep[], runId: string = ctx.run.id): Promise<Set<string>> {
  try {
    const changes = await setup.appRepo.listChanges(runId, { itemId })
    return new Set(changes.flatMap((c) => (c.accountId === null ? [] : [c.accountId])))
  } catch (err) {
    logRunProblem(ctx, `Could not read the changes of item ${itemId}, so its pages are left out of the run memory`, err)
    return new Set(steps.flatMap((s) => (s.accountId === null ? [] : [s.accountId])))
  }
}
