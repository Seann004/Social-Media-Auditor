/**
 * An app evidence run: each checklist item the auditor picked is answered from every saved page of the app. An item these leave
 * open is looked for in the app with the test accounts, and every changed setting is put back. A re-assess answers from the
 * saved pages again without a browser. Like a pages run, it never
 * changes an answer or the score.
 */
import { answerAfterCheck, auditMemoryOf, betterOf, helpOf, isSettled, rememberVisit, screensFor, type AuditMemory } from './appAuditItem.js'
import { itemTokenLimit, runTokenCap } from './appBudget.js'
import { nextPosition } from './appCollect.js'
import { liveHighlighter, type Judgement } from './appJudge.js'
import type { AppRepository } from './appRepository.js'
import { appMapOf } from './appMap.js'
import { unfinishedAppItems } from './appRunPlan.js'
import {
  checkInApp,
  closeCheckSetup,
  configuredApp,
  openCheckSetup,
  pagesOf,
  putBack,
  seenScreenLines,
  setupOf,
  SETUP_REMOVED,
  type CheckSetup,
  type HelpState,
} from './appRunSetup.js'
import { TIME_LIMIT_REASON } from './appSafetyBlock.js'
import { isFullSweep } from './appSteps.js'
import type { AppChange, AppStep, StoppedBy } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { APP_JUDGE_TOKENS, APP_MAX_HELP_PAGES, APP_SEEN_SCREENS_LINES } from './config.js'
import { endItemRun, judgeOrStop, pickedItems, withResult, type ItemResult, type Progress } from './itemRun.js'
import { judgeReserveOf } from './mapCost.js'
import { withPassageCache } from './passageCache.js'
import { answerWithLiveProof } from './proofCheck.js'
import {
  createMeter,
  endIfRunGone,
  isGroqLimit,
  isRunGone,
  loadChecklist,
  logRunProblem,
  RunFailure,
  RunGoneError,
  updateRun,
  type RunCtx,
} from './runnerShared.js'
import type { PageSummary, Suggestion } from './types.js'

export { blockWaitSetting, memoryStepsOf, seenScreenLines } from './appRunSetup.js'
export { appPartialSummary, itemIdsOfLostCategories } from './itemRun.js'
export type { AppRunnerDeps } from './runnerShared.js'

/** What the run knows and carries from one item to the next. */
interface Carried {
  /** Every saved page of the app, with those this run opened. */
  memory: AuditMemory
  help: HelpState
  leftChanged: AppChange[]
  /** Whether an item was looked for in the app already: the settings are opened once, in the first such check. */
  isToured: boolean
}

/** A judgement with the sentence that goes with it when it is stored. */
interface Kept {
  judgement: Judgement
  addition: string | null
}

/** An item whose judgement found no answer or only "partly", kept unsaved until the end of the run. */
interface Waiting extends Kept {
  item: AssessItem
  steps: AppStep[]
  stoppedBy: StoppedBy | null
  /** How many screens of the run it was judged from. */
  seen: number
}

interface Checked {
  result: ItemResult
  carried: Carried
  waiting: Waiting | null
}

const mayImprove = (j: Judgement): boolean => j.result === null || j.result === 'partially'
const store = ({ judgement, addition }: Kept): Promise<Suggestion | null> => judgement.store(addition ?? undefined)

/** What to keep back for judging each item, by the length of the pages known now. */
async function reserveFor(ctx: RunCtx, memory: AuditMemory): Promise<number> {
  try {
    return judgeReserveOf(await appMapOf(ctx, memory))
  } catch (err) {
    await endIfRunGone(ctx)
    logRunProblem(ctx, 'Could not read the saved pages to work out what judging an item costs', err)
    return APP_JUDGE_TOKENS
  }
}

/**
 * Answers one item: from the saved pages first, and only when these leave it open by looking in the app. A stop of 'error'
 * leaves the item without a suggestion and lets the run go on.
 */
async function checkOne(ctx: RunCtx, setup: CheckSetup, item: AssessItem, carried: Carried, itemsLeft: number): Promise<Checked> {
  const { meter, runCap: cap } = setup
  const budget = { meter, maxTokens: cap }
  const used = meter.used()
  let known = carried
  const read = await judgeOrStop(ctx, budget, () => answerWithLiveProof(ctx, setup, { item, memory: carried.memory, place: item.place ?? null, stoppedBy: null, meter, cap }))
  if (read.stop !== null) return { result: { created: null, stop: read.stop }, carried, waiting: null }
  if (read.created !== null) known = { ...known, memory: read.created.memory }
  const first: Kept | null = read.created
  // Stored also when this answer used up the budget: it is paid for.
  if (first !== null && isSettled(first.judgement)) return { result: await judgeOrStop(ctx, { meter, maxTokens: Infinity }, () => store(first)), carried: known, waiting: null }
  const limit = itemTokenLimit({ used, runCap: cap, itemsLeft, judgeReserve: await reserveFor(ctx, known.memory) })
  const checked = await lookInApp(ctx, setup, item, { ...known, isToured: true }, first, { limit, tour: !carried.isToured })
  // Looking in the app gave no judgement: what the saved pages partly showed is kept. An item they left open stays unfinished, with
  // its earlier answer.
  const isLost = checked.result.created === null && checked.waiting === null && first !== null && first.judgement.result !== null
  return isLost ? { ...checked, waiting: { ...first, item, steps: [], stoppedBy: null, seen: checked.carried.memory.visited.length } } : checked
}

/** Looks for the item in the app and judges it from what that showed and every page known before. `first`: what the saved pages said. */
async function lookInApp(ctx: RunCtx, setup: CheckSetup, item: AssessItem, known: Carried, first: Kept | null, { limit, tour }: { limit: number; tour: boolean }): Promise<Checked> {
  const { memory } = known
  const { appRepo, meter, runCap: cap } = setup
  const seen = screensFor(item, memory).filter((s) => !isFullSweep(s)).slice(-APP_SEEN_SCREENS_LINES)
  const { outcome, steps, help } = await checkInApp(ctx, setup, {
    item,
    leftChanged: known.leftChanged,
    help: known.help,
    seenScreens: seenScreenLines(seen, await pagesOf(ctx, seen)),
    seenAreJudged: true,
    sweptSettings: memory.swept,
    tour,
    // Its proof page may have been opened again before.
    firstPosition: nextPosition(await appRepo.listSteps(ctx.run.id, item.id)),
    itemTokenLimit: limit,
  })
  const now: AuditMemory = { ...memory, swept: outcome.sweptSettings, help: (await helpOf(ctx, appRepo, memory.screens)) ?? memory.help }
  const carried: Carried = { ...known, help: help ?? known.help, memory: await rememberVisit(ctx, appRepo, now, item.id, steps) }
  if (outcome.stop !== null) return { result: { created: null, stop: outcome.stop === 'error' ? null : outcome.stop }, carried, waiting: null }

  const { stoppedBy } = outcome
  let waiting: Waiting | null = null
  const result = await judgeOrStop(ctx, { meter, maxTokens: cap }, async () => {
    const highlighter = liveHighlighter(ctx, setup.pool, steps, await pagesOf(ctx, steps))
    const found = await answerAfterCheck(ctx, appRepo, now, { item, steps, stoppedBy, highlighter, meter, cap })
    const better: Kept = first !== null && betterOf(first.judgement, found) === first.judgement ? first : { judgement: found, addition: null }
    if (!mayImprove(better.judgement)) return store(better)
    // Judged again at the end of the run, with what later items saw. Its close-ups are taken now, while its pages are still open.
    waiting = { ...better, judgement: await better.judgement.hold(), item, steps, stoppedBy, seen: carried.memory.visited.length }
    return null
  })
  // The app's daily time limit: nothing more can be seen on that account today, so the run stops after this item.
  const isTimeLimit = stoppedBy?.detail === TIME_LIMIT_REASON && result.stop === null
  return { result: isTimeLimit ? { ...result, stop: 'app_time_limit' } : result, carried, waiting }
}

/**
 * Judges the waiting items again with everything the whole run saw. A second judgement replaces the
 * first only when it is a "yes" or "no" with a verified quote. Whatever happens (time, token cap, a
 * failed call), every waiting item ends with exactly one stored suggestion. After a failure (`again` false)
 * only the first judgements are stored: no AI call is made.
 */
async function judgeWaitingAgain(ctx: RunCtx, setup: CheckSetup, waiting: readonly Waiting[], memory: AuditMemory, again: boolean): Promise<Suggestion[]> {
  const chosen = new Map<Waiting, Judgement>()
  const created: Suggestion[] = []
  try {
    // The same pages would only give the same answer.
    for (const w of again ? waiting.filter(({ seen }) => memory.visited.length > seen) : []) {
      if (ctx.signal.aborted || setup.meter.used() >= setup.runCap) break
      const second = await judgeAgain(ctx, setup, w, memory)
      if (second === 'limit') break
      if (second?.verifiedAnswer === true) chosen.set(w, second)
    }
  } finally {
    // Stored even when re-judging stopped partway, so no first judgement is lost.
    for (const w of waiting) {
      const better = chosen.get(w)
      // If the better judgement cannot be stored, the first still can be.
      const stored = (better === undefined ? null : await storeQuietly(ctx, { judgement: better, addition: null })) ?? (await storeQuietly(ctx, w))
      if (stored !== null) created.push(stored)
    }
  }
  return created
}

/** The second judgement; null when it failed, 'limit' when the AI limit was reached (no more calls are worth making). */
async function judgeAgain(ctx: RunCtx, { appRepo, meter, runCap }: CheckSetup, { item, steps, stoppedBy }: Waiting, memory: AuditMemory): Promise<Judgement | null | 'limit'> {
  try {
    return await answerAfterCheck(ctx, appRepo, memory, { item, steps, stoppedBy, meter, cap: runCap })
  } catch (err) {
    if (err instanceof RunGoneError) throw err
    if (isGroqLimit(err)) return 'limit'
    await endIfRunGone(ctx)
    logRunProblem(ctx, `Could not judge item ${item.id} again; its first judgement is kept`, err)
    return null
  }
}

async function storeQuietly(ctx: RunCtx, kept: Kept): Promise<Suggestion | null> {
  try {
    return await store(kept)
  } catch (err) {
    if (err instanceof RunGoneError) throw err
    logRunProblem(ctx, 'Could not store a judgement', err)
    return null
  }
}

async function checkItems(ctx: RunCtx, setup: CheckSetup, items: AssessItem[], memory: AuditMemory): Promise<Progress> {
  let progress: Progress = { done: 0, stop: null, created: [] }
  let carried: Carried = { memory, help: { read: new Set(), pagesLeft: APP_MAX_HELP_PAGES }, leftChanged: [], isToured: false }
  const waiting: Waiting[] = []
  let finished = false
  try {
    for (const [at, item] of items.entries()) {
      if (progress.stop !== null) break
      await updateRun(ctx, { currentItemId: item.id, currentStep: 0 })
      let result: ItemResult
      try {
        const checked = await checkOne(ctx, setup, item, carried, items.length - at)
        result = checked.result
        carried = checked.carried
        if (checked.waiting !== null) waiting.push(checked.waiting)
      } finally {
        carried = { ...carried, leftChanged: [...carried.leftChanged, ...(await putBack(ctx, setup, item.id))] }
      }
      // An app may renew a sign-in while it is used: kept after each item, none is lost with a server that stops.
      await setup.pool.saveSignIns()
      progress = withResult(progress, result)
      await updateRun(ctx, { categoriesDone: progress.done, tokensUsed: setup.meter.used() })
    }
    finished = true
  } finally {
    // After an AI limit no second call can succeed: only the first judgements are stored.
    const stored = await judgeWaitingAgain(ctx, setup, waiting, carried.memory, finished && progress.stop !== 'limit')
    progress = { ...progress, created: [...progress.created, ...stored] }
  }
  await updateRun(ctx, { tokensUsed: setup.meter.used() })
  return progress
}

/** What is known of the app before the first item: every page that was saved of it. */
async function memoryOf(ctx: RunCtx, platform: string): Promise<AuditMemory> {
  const { appRepo } = configuredApp(ctx)
  const app = await setupOf(ctx, appRepo)
  // A re-assess doesn't open the app: it judges what the captured run did, also when its test accounts are gone.
  if (app === null && ctx.run.capturedInRunId === ctx.run.id) throw new RunFailure(SETUP_REMOVED)
  return auditMemoryOf(ctx, appRepo, app, platform)
}

/** The run with a store that reads each page's text once: every item is answered from the same pages. */
const withCachedPages = (ctx: RunCtx): RunCtx => ({ ...ctx, deps: { ...ctx.deps, repo: withPassageCache(ctx.deps.repo) } })

async function checkAndJudge(ctx: RunCtx): Promise<void> {
  const { items, platform } = await loadChecklist(ctx)
  const checked = pickedItems(items, ctx.run.checkedItemIds)
  await updateRun(ctx, { categoriesTotal: checked.length })
  const meter = createMeter()
  const setup = await openCheckSetup(ctx, { platform, items: checked, runCap: runTokenCap(checked.length), meter })
  let progress: Progress
  try {
    progress = await checkItems(ctx, setup, checked, await memoryOf(ctx, platform))
  } finally {
    await closeCheckSetup(ctx, setup)
  }
  const own = new Set(progress.created.map((s) => s.itemId))
  await endItemRun(ctx, items, progress, checked.filter((i) => !own.has(i.id)).map((i) => i.id), meter, true)
}

/** The page that stopped the check, from its blocked step. */
function stoppedByOf(steps: AppStep[], pages: ReadonlyMap<string, PageSummary>): StoppedBy | null {
  const blocked = steps.find((s) => s.outcome === 'blocked' && s.pageId !== null)
  const page = blocked?.pageId ? pages.get(blocked.pageId) : undefined
  return page === undefined ? null : { url: page.finalUrl ?? page.url, detail: page.accessDetail ?? '' }
}

/** The items the captured run came to: looked for in the app, or answered from the pages saved before. */
async function reachedIn(ctx: RunCtx, steps: readonly AppStep[]): Promise<Set<string>> {
  const answers = await ctx.deps.repo.listSuggestions(ctx.run.capturedInRunId)
  const own = answers.filter((s) => s.source === 'app' && s.originSuggestionId === null)
  return new Set([...steps.flatMap((s) => s.itemId ?? []), ...own.map((s) => s.itemId)])
}

/** The checked items a re-assess judges: every one the captured run came to, or for the unfinished, those still to judge. */
async function reassessTargets(ctx: RunCtx, appRepo: AppRepository, checked: AssessItem[], reached: ReadonlySet<string>): Promise<Set<string>> {
  const all = new Set(checked.filter((i) => reached.has(i.id)).map((i) => i.id))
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
  const memory = await memoryOf(ctx, platform)
  // Without the test accounts no saved page is left: only what was looked for in the app can be judged again.
  const reached = memory.accounts.length === 0 ? new Set(steps.flatMap((s) => s.itemId ?? [])) : await reachedIn(ctx, steps)
  const targets = await reassessTargets(ctx, appRepo, checked, reached)
  await updateRun(ctx, { categoriesTotal: targets.size })

  const pages = await pagesOf(ctx, steps.filter((s) => s.outcome === 'blocked'))
  const meter = createMeter()
  const runCap = runTokenCap(targets.size)
  let progress: Progress = { done: 0, stop: null, created: [] }
  for (const item of checked) {
    if (progress.stop !== null) break
    if (!targets.has(item.id)) continue
    const itemSteps = steps.filter((s) => s.itemId === item.id)
    await updateRun(ctx, { currentItemId: item.id, currentStep: 0 })
    const result = await judgeOrStop(ctx, { meter, maxTokens: runCap }, async () =>
      (await answerAfterCheck(ctx, appRepo, memory, { item, steps: itemSteps, stoppedBy: stoppedByOf(itemSteps, pages), meter, cap: runCap })).store(),
    )
    progress = withResult(progress, result)
    await updateRun(ctx, { categoriesDone: progress.done, tokensUsed: meter.used() })
  }
  const own = new Set(progress.created.map((s) => s.itemId))
  // An item not judged again keeps its carried suggestion, unless the captured run never came to it.
  const notChecked = checked.filter((i) => !own.has(i.id) && (targets.has(i.id) || !reached.has(i.id))).map((i) => i.id)
  await endItemRun(ctx, items, progress, notChecked, meter, false)
}

/** Ends a check that a server restart cut off with the answers it has. Its browser is gone, so nothing is opened or asked any more. */
async function endCutOff(ctx: RunCtx): Promise<void> {
  const { items } = await loadChecklist(ctx)
  const created = (await ctx.deps.repo.listSuggestions(ctx.run.id)).filter((s) => s.originSuggestionId === null)
  const own = new Set(created.map((s) => s.itemId))
  const notChecked = ctx.run.checkedItemIds.filter((id) => !own.has(id))
  const meter = createMeter()
  meter.add(ctx.run.tokensUsed)
  await endItemRun(ctx, items, { done: created.length, stop: 'lost', created }, notChecked, meter, true)
}

/**
 * Runs an app run: a capture run checks each picked item in the app, a re-assess judges the steps an
 * earlier app run recorded. Robots.txt and the recorded permission do not apply. Whatever goes wrong
 * is thrown on to runEvidenceJob, which ends the run.
 */
export async function executeAppRun(ctx: RunCtx): Promise<void> {
  const isCapture = ctx.run.capturedInRunId === ctx.run.id
  if (isCapture && ctx.run.startedAt !== null) return endCutOff(ctx)
  await updateRun(ctx, { status: isCapture ? 'capturing' : 'assessing', startedAt: new Date().toISOString(), model: ctx.deps.model })
  if (isCapture) await checkAndJudge(withCachedPages(ctx))
  else await reassess(withCachedPages(ctx))
}
