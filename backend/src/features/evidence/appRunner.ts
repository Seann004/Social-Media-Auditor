/**
 * An app evidence run: for each checklist item the auditor picked, the AI checks it inside the
 * platform's web app with the test accounts, the steps are judged, and every changed setting is put
 * back. A re-assess judges the recorded steps again without a browser. Like a pages run, it never
 * changes an answer or the score.
 */
import { itemTokenLimit, runTokenCap } from './appBudget.js'
import type { HelpPages } from './appHelpPages.js'
import { judgeItem, judgeRound, liveHighlighter, type JudgeInput, type Judgement } from './appJudge.js'
import type { AppRepository } from './appRepository.js'
import { unfinishedAppItems } from './appRunPlan.js'
import {
  changedAccountsOf,
  checkInApp,
  closeCheckSetup,
  configuredApp,
  helpPagesOf,
  memoryStepsOf,
  openCheckSetup,
  pagesOf,
  putBack,
  seenScreenLines,
  setupOf,
  type CheckSetup,
  type HelpState,
} from './appRunSetup.js'
import { TIME_LIMIT_REASON } from './appSafetyBlock.js'
import { isAiFinish } from './appSteps.js'
import type { AppChange, AppStep, StoppedBy } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { APP_MAX_HELP_PAGES } from './config.js'
import { endItemRun, judgeOrStop, pickedItems, withResult, type ItemResult, type Progress } from './itemRun.js'
import { agentAccountOf } from './loginKind.js'
import {
  createMeter,
  endIfRunGone,
  isGroqLimit,
  isRunGone,
  loadChecklist,
  logRunProblem,
  RunGoneError,
  updateRun,
  type RunCtx,
} from './runnerShared.js'
import type { CapturedPage, Suggestion } from './types.js'

export { blockWaitSetting, memoryStepsOf, seenScreenLines } from './appRunSetup.js'
export { appPartialSummary, itemIdsOfLostCategories } from './itemRun.js'
export type { AppRunnerDeps } from './runnerShared.js'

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
  const checked = await checkInApp(ctx, setup, { item, leftChanged, help, seenScreens, sweptSettings: swept, tour, itemTokenLimit: itemLimit })
  const { outcome, steps } = checked
  if (outcome.stop !== null) return { result: { created: null, stop: outcome.stop === 'error' ? null : outcome.stop }, help, steps, swept: outcome.sweptSettings, waiting: null }
  const pages = await pagesOf(ctx, ctx.run.id, outcome.steps)
  const helpPages = await helpPagesOf(ctx, setup.appRepo)
  const input: JudgeInput = {
    item,
    platform: setup.platform,
    steps,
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
  return { result: timeLimit ? { ...result, stop: 'app_time_limit' } : result, help: checked.help ?? help, steps, swept: outcome.sweptSettings, waiting }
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

async function checkAndJudge(ctx: RunCtx): Promise<void> {
  const { items, platform } = await loadChecklist(ctx)
  const checked = pickedItems(items, ctx.run.checkedItemIds)
  await updateRun(ctx, { categoriesTotal: checked.length })
  const meter = createMeter()
  const setup = await openCheckSetup(ctx, { platform, items: checked, runCap: runTokenCap(checked.length), meter })
  let progress: Progress
  try {
    progress = await checkItems(ctx, setup, checked)
  } finally {
    await closeCheckSetup(ctx, setup)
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
  const withSteps = new Set(steps.flatMap((s) => (s.itemId === null ? [] : [s.itemId])))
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
