/**
 * An app evidence run: for each checklist item the auditor picked, the AI checks it inside the
 * platform's web app with the test accounts, the steps are judged, and every changed setting is put
 * back. A re-assess judges the recorded steps again without a browser. Like a pages run, it never
 * changes an answer or the score.
 */
import { createPasswordGate } from './appConnection.js'
import { setupProjectOf, whyNobodyCanBeUsed, type ProjectSetup } from './appSharedSetup.js'
import { createSignInStore } from './appSignIn.js'
import { decideStep as groqDecideStep } from './appAgent.js'
import { runCheck, type CheckDeps } from './appCheck.js'
import { agentAccountOf } from './loginKind.js'
import { loadHelpPages, readHelpPages, type HelpPages } from './appHelpPages.js'
import { searchHelp } from './appHelpSearch.js'
import { TIME_LIMIT_REASON } from './appSafetyBlock.js'
import { judgeItem, judgeRound, liveHighlighter, type JudgeInput, type Judgement } from './appJudge.js'
import type { AppRepository } from './appRepository.js'
import { restoreChanges } from './appRestore.js'
import { unfinishedAppItems } from './appRunPlan.js'
import type { SafetyContext } from './appSafety.js'
import { createSessionPool, type AppSessionPool } from './appSession.js'
import { isAiFinish, recordStep, SYSTEM_STEP } from './appSteps.js'
import type { AgentAccount, AppChange, AppSource, AppStep, StoppedBy } from './appTypes.js'
import type { AssessItem } from './assess.js'
import type { HelpLink } from './appHelpLinks.js'
import { isOwnChrome } from './browser.js'
import { itemTokenLimit, runTokenCap } from './appBudget.js'
import { registerLiveRun, removeLiveRun } from './liveRun.js'
import { APP_BLOCK_POLL_MS, APP_BLOCK_WAIT_MS, APP_MAX_HELP_PAGES, APP_RESTORE_GRACE_MS, SIGN_IN_WAIT_MS } from './config.js'
import { endItemRun, judgeOrStop, pickedItems, withResult, type ItemResult, type Progress } from './itemRun.js'
import type { Suggestion } from './types.js'
import type { TokenMeter } from './runnerAssess.js'
import {
  createMeter,
  endIfRunGone,
  isGroqLimit,
  isRunGone, loadChecklist,
  logRunProblem,
  RunFailure,
  RunGoneError,
  updateRun,
  type AppRunnerDeps,
  type RunCtx,
} from './runnerShared.js'
import type { CapturedPage } from './types.js'

/**
 * A bot check is waited out so a person can clear it: in the auditor's own Chrome window, or in website runs through
 * the live view in the run panel. SafetyAudit never clears it itself.
 */
export function blockWaitSetting(): CheckDeps['blockWait'] {
  return { maxMs: APP_BLOCK_WAIT_MS, pollMs: APP_BLOCK_POLL_MS, where: isOwnChrome() ? 'own_chrome' : 'live_view' }
}

export { appPartialSummary, itemIdsOfLostCategories } from './itemRun.js'
export type { AppRunnerDeps } from './runnerShared.js'

const NOT_CONFIGURED = "Checking inside the app isn't configured on this server."
const SETUP_REMOVED = 'The app address or test accounts were removed before the run started.'
const NEEDS_RECONNECTING = 'it needs reconnecting'

/** What a capture run checks with: the app, its accounts and an open session pool. */
interface CheckSetup {
  appRepo: AppRepository
  checkDeps: CheckDeps
  source: AppSource
  agents: AgentAccount[]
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
interface HelpState {
  read: ReadonlySet<string>
  pagesLeft: number
}

const HELP_READ = 'read the help pages the app links to'

function abortedOf(signal: AbortSignal): Promise<null> {
  if (signal.aborted) return Promise.resolve(null)
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }))
}

/**
 * The help pages for the judge: those the app run whose steps are judged read itself, and those the auditor listed. A failure
 * to load them is logged, and the items are judged without them.
 */
async function helpPagesOf(ctx: RunCtx, appRepo: AppRepository): Promise<HelpPages | undefined> {
  try {
    return await loadHelpPages(ctx.deps.repo, appRepo, ctx.run.projectId, ctx.run.capturedInRunId)
  } catch (err) {
    logRunProblem(ctx, 'Could not read the help pages, so the items are judged from the app steps only', err)
    return undefined
  }
}

/** The stored pages of the given steps, for close-ups. Without them, the card shows the step screenshots. */
async function pagesOf(ctx: RunCtx, capturedInRunId: string, steps: AppStep[]): Promise<Map<string, CapturedPage>> {
  const wanted = new Set(steps.flatMap((s) => (s.pageId === null ? [] : [s.pageId])))
  if (wanted.size === 0) return new Map()
  try {
    const pages = await ctx.deps.repo.listPages(capturedInRunId)
    return new Map(pages.filter((p) => wanted.has(p.id)).map((p) => [p.id, p]))
  } catch (err) {
    logRunProblem(ctx, 'Could not read the pages of the steps', err)
    return new Map()
  }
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

/** Puts back what this item's check changed, read afresh so that a check that threw is covered too. Returns what stays changed. Never throws. */
async function putBack(ctx: RunCtx, setup: CheckSetup, itemId: string): Promise<AppChange[]> {
  const deadline = restoreDeadline(ctx.signal, setup.restoreGraceMs, setup.endSessions)
  try {
    let changes: AppChange[]
    try {
      changes = await setup.appRepo.listChanges(ctx.run.id, { itemId, unrestoredOnly: true })
    } catch (err) {
      logRunProblem(ctx, `Could not read the changes of item ${itemId}, so they were not put back`, err)
      return []
    }
    const safety: SafetyContext = { accounts: setup.agents, currentAccount: null, appUrl: setup.source.appUrl, loginDomains: setup.source.loginDomains }
    const results = await restoreChanges(setup.pool, changes, setup.appRepo, deadline.signal, safety)
    return results.filter((c) => !c.restored)
  } finally {
    deadline.stop()
  }
}

/**
 * Reads the help pages the check's pages linked to and this run has not read yet, and records what was read as a SafetyAudit
 * step of the item, after its own steps. Gives the item's steps with that step, and what is left of the run's help reading.
 */
async function readHelpAfter(ctx: RunCtx, setup: CheckSetup, item: AssessItem, outcome: { steps: AppStep[]; helpLinks: HelpLink[] }, help: HelpState) {
  const reading = await readHelpPages(ctx, { links: outcome.helpLinks, appUrl: setup.source.appUrl, items: setup.items, alreadyRead: help.read, pagesLeft: help.pagesLeft })
  const next: HelpState = { read: new Set([...help.read, ...reading.started, ...reading.read]), pagesLeft: help.pagesLeft - reading.visited }
  if (reading.pages.length === 0) return { steps: outcome.steps, help: next }
  const detail = reading.pages.map((p) => (p.title ? `"${p.title}" (${p.url})` : p.url)).join(', ')
  const step = await recordStep(
    { run: { id: ctx.run.id, projectId: ctx.run.projectId }, itemId: item.id, repo: ctx.deps.repo, screenshots: ctx.deps.screenshots, appRepo: setup.appRepo },
    { position: outcome.steps.length + 1, account: null, action: SYSTEM_STEP, outcome: 'done', detail, refusalReason: null, view: null, screenshot: null, description: HELP_READ },
  )
  return { steps: [...outcome.steps, step], help: next }
}

/**
 * The run memory as the explorer reads it: one line per screen earlier items saved ("account | title | address"), each
 * screen once, in the order first seen.
 */
export function seenScreenLines(steps: readonly AppStep[], pages: ReadonlyMap<string, CapturedPage>): string[] {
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
async function changedAccountsOf(ctx: RunCtx, setup: Pick<CheckSetup, 'appRepo'>, itemId: string, steps: readonly AppStep[], runId: string = ctx.run.id): Promise<Set<string>> {
  try {
    const changes = await setup.appRepo.listChanges(runId, { itemId })
    return new Set(changes.flatMap((c) => (c.accountId === null ? [] : [c.accountId])))
  } catch (err) {
    logRunProblem(ctx, `Could not read the changes of item ${itemId}, so its pages are left out of the run memory`, err)
    return new Set(steps.flatMap((s) => (s.accountId === null ? [] : [s.accountId])))
  }
}

/** Checks and judges one item. A stop of 'error' leaves the item without a suggestion and lets the run go on. */
async function checkOne(
  ctx: RunCtx,
  setup: CheckSetup,
  item: AssessItem,
  leftChanged: AppChange[],
  help: HelpState,
  itemsLeft: number,
  memory: readonly AppStep[],
  swept: ReadonlySet<string>,
  tour: boolean,
): Promise<{ result: ItemResult; help: HelpState; steps: AppStep[]; swept: ReadonlySet<string>; waiting: Waiting | null }> {
  const itemLimit = itemTokenLimit({ used: setup.meter.used(), runCap: setup.runCap, itemsLeft })
  const seenScreens = seenScreenLines(memory, await pagesOf(ctx, ctx.run.id, [...memory]))
  const outcome = await runCheck(
    {
      run: { id: ctx.run.id, projectId: ctx.run.projectId },
      item,
      platform: setup.platform,
      accounts: setup.agents,
      app: setup.source,
      pool: setup.pool,
      leftChanged,
      meter: setup.meter,
      signal: ctx.signal,
      onStep: async (position) => {
        await updateRun(ctx, { currentStep: position })
      },
      seenScreens,
      sweptSettings: swept,
      onAccount: setup.onAccount,
      tour,
    },
    { ...setup.checkDeps, tokenCap: setup.runCap, itemTokenLimit: itemLimit },
  )
  if (outcome.stop !== null) return { result: { created: null, stop: outcome.stop === 'error' ? null : outcome.stop }, help, steps: outcome.steps, swept: outcome.sweptSettings, waiting: null }
  const read = await readHelpAfter(ctx, setup, item, outcome, help)
  const pages = await pagesOf(ctx, ctx.run.id, outcome.steps)
  const helpPages = await helpPagesOf(ctx, setup.appRepo)
  const input: JudgeInput = {
    item,
    platform: setup.platform,
    steps: read.steps,
    evidenceSteps: outcome.evidenceSteps,
    stoppedBy: outcome.stoppedBy,
    meter: setup.meter,
    highlighter: liveHighlighter(ctx, setup.pool, outcome.steps, pages),
    helpPages,
    accounts: setup.agents,
    earlierSteps: memory,
    maxTokens: setup.runCap,
  }
  let waiting: Waiting | null = null
  const result = await judgeOrStop(ctx, { meter: setup.meter, maxTokens: setup.runCap }, async () => {
    const first = await judgeRound(ctx, input)
    if (!mayImprove(first)) return first.store()
    // No answer or only "partly": judged again at the end of the run, with what later items saw.
    // Its close-ups are taken now, while its pages are still open.
    waiting = { input, first: await first.hold() }
    return null
  })
  // The app's daily time limit: nothing more can be seen on that account today, so the run stops after this item.
  const timeLimit = outcome.stoppedBy?.detail === TIME_LIMIT_REASON && result.stop === null
  return { result: timeLimit ? { ...result, stop: 'app_time_limit' } : result, help: read.help, steps: read.steps, swept: outcome.sweptSettings, waiting }
}

/** An item whose first judgement found no answer or only "partly", kept unsaved until the end of the run. */
interface Waiting {
  input: JudgeInput
  first: Judgement
}

const mayImprove = (j: Judgement): boolean => j.result === null || j.result === 'partially'

/**
 * Judges the waiting items again with everything the whole run saw. A second judgement replaces the
 * first only when it is a "yes" or "no" with a verified quote. Whatever happens (time, token cap, a
 * failed call), every waiting item ends with exactly one stored suggestion. After a failure (`again` false)
 * only the first judgements are stored: no AI call is made.
 */
async function judgeWaitingAgain(ctx: RunCtx, setup: CheckSetup, waiting: readonly Waiting[], memory: readonly AppStep[], again: boolean): Promise<Suggestion[]> {
  const chosen = new Map<Waiting, Judgement>()
  const created: Suggestion[] = []
  try {
    const helpPages = !again || waiting.length === 0 ? undefined : await helpPagesOf(ctx, setup.appRepo)
    for (const w of again ? waiting : []) {
      if (ctx.signal.aborted || setup.meter.used() >= setup.runCap) break
      const second = await judgeAgain(ctx, w, memory, helpPages)
      if (second === 'limit') break
      if (second?.verifiedAnswer === true) chosen.set(w, second)
    }
  } finally {
    // Stored even when re-judging stopped partway, so no first judgement is lost.
    for (const w of waiting) {
      const better = chosen.get(w)
      // If the better judgement cannot be stored, the first still can be.
      const stored = (better === undefined ? null : await storeQuietly(ctx, better)) ?? (await storeQuietly(ctx, w.first))
      if (stored !== null) created.push(stored)
    }
  }
  return created
}

/** The second judgement; null when it failed, 'limit' when the AI limit was reached (no more calls are worth making). */
async function judgeAgain(ctx: RunCtx, w: Waiting, memory: readonly AppStep[], helpPages: HelpPages | undefined): Promise<Judgement | null | 'limit'> {
  try {
    const earlierSteps = memory.filter((s) => s.itemId !== w.input.item.id)
    return await judgeRound(ctx, { ...w.input, earlierSteps, helpPages, highlighter: null })
  } catch (err) {
    if (err instanceof RunGoneError) throw err
    if (isGroqLimit(err)) return 'limit'
    await endIfRunGone(ctx)
    logRunProblem(ctx, `Could not judge item ${w.input.item.id} again; its first judgement is kept`, err)
    return null
  }
}

async function storeQuietly(ctx: RunCtx, j: Judgement): Promise<Suggestion | null> {
  try {
    return await j.store()
  } catch (err) {
    if (err instanceof RunGoneError) throw err
    logRunProblem(ctx, 'Could not store a judgement', err)
    return null
  }
}

async function checkItems(ctx: RunCtx, setup: CheckSetup, items: AssessItem[]): Promise<Progress> {
  let progress: Progress = { done: 0, stop: null, created: [] }
  let leftChanged: AppChange[] = []
  let help: HelpState = { read: new Set(), pagesLeft: APP_MAX_HELP_PAGES }
  // The run memory: every step earlier items recorded, read by the next items' explorer and judge.
  let memory: AppStep[] = []
  // The settings sections opened so far, per account: a later item's sweep goes on from there instead of starting over.
  let swept: ReadonlySet<string> = new Set()
  const waiting: Waiting[] = []
  let finished = false
  try {
    for (const [at, item] of items.entries()) {
      if (progress.stop !== null) break
      await updateRun(ctx, { currentItemId: item.id, currentStep: 0 })
      let result: ItemResult
      try {
        const checked = await checkOne(ctx, setup, item, leftChanged, help, items.length - at, memory, swept, at === 0)
        result = checked.result
        help = checked.help
        swept = checked.swept
        if (checked.waiting !== null) waiting.push(checked.waiting)
        memory = [...memory, ...memoryStepsOf(checked.steps, await changedAccountsOf(ctx, setup, item.id, checked.steps))]
      } finally {
        leftChanged = [...leftChanged, ...(await putBack(ctx, setup, item.id))]
      }
      // An app may renew a sign-in while it is used: kept after each item, none is lost with a server that stops.
      await setup.pool.saveSignIns()
      progress = withResult(progress, result)
      await updateRun(ctx, { categoriesDone: progress.done, tokensUsed: setup.meter.used() })
    }
    finished = true
  } finally {
    // After an AI limit no second call can succeed: only the first judgements are stored.
    const stored = await judgeWaitingAgain(ctx, setup, waiting, memory, finished && progress.stop !== 'limit')
    progress = { ...progress, created: [...progress.created, ...stored] }
  }
  await updateRun(ctx, { tokensUsed: setup.meter.used() })
  return progress
}

function configuredApp(ctx: RunCtx): AppRunnerDeps {
  if (ctx.deps.app === null) throw new RunFailure(NOT_CONFIGURED)
  return ctx.deps.app
}

/** The app address and accounts the run uses, which another project may hold. */
const setupOf = (ctx: RunCtx, appRepo: AppRepository): Promise<ProjectSetup | null> => setupProjectOf({ appRepo, audit: ctx.deps.audit }, ctx.run.projectId)

async function loadAppSetup(ctx: RunCtx, appRepo: AppRepository): Promise<ProjectSetup> {
  const setup = await setupOf(ctx, appRepo)
  if (setup === null) throw new RunFailure(SETUP_REMOVED)
  const why = whyNobodyCanBeUsed(setup)
  if (why !== null) throw new RunFailure(why)
  return setup
}

async function closePool(ctx: RunCtx, pool: AppSessionPool): Promise<void> {
  try {
    await pool.closeAll()
  } catch (err) {
    logRunProblem(ctx, 'Could not close the app sessions', err)
  }
}

async function checkAndJudge(ctx: RunCtx): Promise<void> {
  const app = configuredApp(ctx)
  const secretKey = app.secretKey
  if (secretKey === null) throw new RunFailure(NOT_CONFIGURED)
  const { source, accounts } = await loadAppSetup(ctx, app.appRepo)
  const waitingForPerson = accounts.filter((a) => a.connection === 'needs_reconnect')
  const { items, platform } = await loadChecklist(ctx)
  const checked = pickedItems(items, ctx.run.checkedItemIds)
  await updateRun(ctx, { categoriesTotal: checked.length })

  const browser = await ctx.browser()
  // The sessions outlive the run's timeout, so that its changes can still be put back (ruling A22).
  // They end when a restore's grace runs out, and in any case when the pool is closed.
  const sessions = new AbortController()
  // Each account keeps its own sealed sign-in between runs, so an app that asks a new device for a code asks once. It is
  // sealed for the project holding the account, whichever project the run belongs to.
  const signIns = createSignInStore({ repo: app.appRepo, key: secretKey, projectId: source.projectId, app: source })
  const pool = createSessionPool({ browser, baseGuard: ctx.deps.guard, app: source, accounts, secretKey, signal: sessions.signal, aborted: abortedOf(sessions.signal), signIns })
  for (const account of waitingForPerson) pool.markUnusable(account.id, NEEDS_RECONNECTING)
  // One gate for the whole run: a password typed in one item isn't typed again in the next.
  const passwordGate = createPasswordGate({ appRepo: app.appRepo, onNeedsPerson: async (account, why, at) => app.notices?.tellReconnect(account, why, at) })
  const meter = createMeter()
  // The live view: anyone on the project can watch the session in use, and clear a bot check while the run waits.
  let liveAccountId: string | null = null
  const { repo, screenshots, apiKey, model } = ctx.deps
  const setup: CheckSetup = {
    appRepo: app.appRepo,
    checkDeps: { repo, screenshots, appRepo: app.appRepo, decideStep: app.decideStep ?? groqDecideStep, apiKey, model, autoSignIn: app.autoSignIn ?? true, autoOpenSettings: app.autoOpenSettings ?? true, blockWait: app.blockWait ?? blockWaitSetting(), passwordGate, signInWaitMs: app.signInWaitMs ?? SIGN_IN_WAIT_MS, searchHelp: (text, startUrls) => searchHelp(ctx, { text, startUrls }) },
    source,
    agents: accounts.map(agentAccountOf),
    pool,
    endSessions: () => sessions.abort(),
    restoreGraceMs: app.restoreGraceMs ?? APP_RESTORE_GRACE_MS,
    platform,
    meter,
    runCap: runTokenCap(checked.length),
    items: checked,
    onAccount: (accountId) => {
      liveAccountId = accountId
    },
  }
  let progress: Progress
  registerLiveRun({
    runId: ctx.run.id,
    projectId: ctx.run.projectId,
    session: () => {
      const current = liveAccountId === null ? null : pool.get(liveAccountId)
      return current === null ? null : { page: () => current.page, livePicture: () => current.livePicture() }
    },
    allowProviders: (on) => pool.allowCaptchaProviders(on),
  })
  try {
    progress = await checkItems(ctx, setup, checked)
  } finally {
    removeLiveRun(ctx.run.id)
    await closePool(ctx, pool)
  }
  const own = new Set(progress.created.map((s) => s.itemId))
  await endItemRun(ctx, items, progress, checked.filter((i) => !own.has(i.id)).map((i) => i.id), meter, true)
}

/** The step numbers the AI named as its evidence when it finished; none when it did not finish. */
function evidenceStepsOf(steps: AppStep[]): number[] {
  const finish = steps.find(isAiFinish)
  if (finish === undefined || finish.action.type !== 'finish') return []
  return [...new Set(finish.action.evidenceSteps)].filter((n) => n >= 1 && n < finish.position)
}

/** The page that stopped the check, from its blocked step. */
function stoppedByOf(steps: AppStep[], pages: ReadonlyMap<string, CapturedPage>): StoppedBy | null {
  const blocked = steps.find((s) => s.outcome === 'blocked' && s.pageId !== null)
  const page = blocked?.pageId ? pages.get(blocked.pageId) : undefined
  return page === undefined ? null : { url: page.finalUrl ?? page.url, detail: page.accessDetail ?? '' }
}

/** The checked items a re-assess judges: every one with steps, or for the unfinished, those still to judge. */
async function reassessTargets(ctx: RunCtx, appRepo: AppRepository, checked: AssessItem[], withSteps: ReadonlySet<string>): Promise<Set<string>> {
  const all = new Set(checked.filter((i) => withSteps.has(i.id)).map((i) => i.id))
  if (ctx.run.scope !== 'unfinished') return all
  const capture = { projectId: ctx.run.projectId, capturedInRunId: ctx.run.capturedInRunId }
  try {
    return new Set(await unfinishedAppItems(ctx.deps.repo, appRepo, capture, [...all]))
  } catch (err) {
    if (await isRunGone(ctx)) throw new RunGoneError()
    logRunProblem(ctx, 'Could not read the earlier suggestions, so every checked item is judged again', err)
    return all
  }
}

async function reassess(ctx: RunCtx): Promise<void> {
  const { appRepo } = configuredApp(ctx)
  const { items, platform } = await loadChecklist(ctx)
  const checked = pickedItems(items, ctx.run.checkedItemIds)
  const steps = await appRepo.listSteps(ctx.run.capturedInRunId)
  const withSteps = new Set(steps.map((s) => s.itemId))
  const targets = await reassessTargets(ctx, appRepo, checked, withSteps)
  await updateRun(ctx, { categoriesTotal: targets.size })

  const pages = await pagesOf(ctx, ctx.run.capturedInRunId, steps.filter((s) => s.outcome === 'blocked'))
  const meter = createMeter()
  const runCap = runTokenCap(targets.size)
  const helpPages = await helpPagesOf(ctx, appRepo)
  const accounts = ((await setupOf(ctx, appRepo))?.accounts ?? []).map(agentAccountOf)
  let progress: Progress = { done: 0, stop: null, created: [] }
  // The run memory, as the capture run built it: each item is judged with the pages the items before it opened.
  let memory: AppStep[] = []
  for (const item of checked) {
    if (progress.stop !== null) break
    const itemSteps = steps.filter((s) => s.itemId === item.id)
    const earlierSteps = memory
    memory = [...memory, ...memoryStepsOf(itemSteps, await changedAccountsOf(ctx, { appRepo }, item.id, itemSteps, ctx.run.capturedInRunId))]
    if (!targets.has(item.id)) continue
    await updateRun(ctx, { currentItemId: item.id, currentStep: 0 })
    const result = await judgeOrStop(ctx, { meter, maxTokens: runCap }, () =>
      judgeItem(ctx, {
        item,
        platform,
        steps: itemSteps,
        evidenceSteps: evidenceStepsOf(itemSteps),
        stoppedBy: stoppedByOf(itemSteps, pages),
        meter,
        highlighter: null,
        helpPages,
        accounts,
        earlierSteps,
        maxTokens: runCap,
      }),
    )
    progress = withResult(progress, result)
    await updateRun(ctx, { categoriesDone: progress.done, tokensUsed: meter.used() })
  }
  const own = new Set(progress.created.map((s) => s.itemId))
  // An item not judged again keeps its carried suggestion, unless it was never opened in the app.
  const notChecked = checked.filter((i) => !own.has(i.id) && (targets.has(i.id) || !withSteps.has(i.id))).map((i) => i.id)
  await endItemRun(ctx, items, progress, notChecked, meter, false)
}

/**
 * Runs an app run: a capture run checks each picked item in the app, a re-assess judges the steps an
 * earlier app run recorded. Robots.txt and the recorded permission do not apply. Whatever goes wrong
 * is thrown on to runEvidenceJob, which ends the run.
 */
export async function executeAppRun(ctx: RunCtx): Promise<void> {
  const isCapture = ctx.run.capturedInRunId === ctx.run.id
  await updateRun(ctx, { status: isCapture ? 'capturing' : 'assessing', startedAt: new Date().toISOString(), model: ctx.deps.model })
  if (isCapture) await checkAndJudge(ctx)
  else await reassess(ctx)
}
