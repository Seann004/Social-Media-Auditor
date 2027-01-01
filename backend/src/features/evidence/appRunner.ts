/**
 * An app evidence run: each checklist item the auditor picked is answered from every saved page of the app. An item these leave
 * open is looked for in the app with the test accounts, and every changed setting is put back. A re-assess answers from the
 * saved pages again without a browser. Like a pages run, it never
 * changes an answer or the score.
 */
import { answerAfterCheck, auditMemoryOf, type AuditMemory } from './appAuditItem.js'
import { runTokenCap } from './appBudget.js'
import type { AppRepository } from './appRepository.js'
import { checkItems } from './appRunItems.js'
import { unfinishedAppItems } from './appRunPlan.js'
import { closeCheckSetup, configuredApp, openCheckSetup, pagesOf, setupOf, SETUP_REMOVED } from './appRunSetup.js'
import type { AppStep, StoppedBy } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { endItemRun, judgeOrStop, pickedItems, withResult, type Progress } from './itemRun.js'
import { withPassageCache } from './passageCache.js'
import { createMeter, isRunGone, loadChecklist, logRunProblem, RunFailure, RunGoneError, updateRun, type RunCtx } from './runnerShared.js'
import { watchServerMemory } from './serverMemory.js'
import type { PageSummary } from './types.js'

export { blockWaitSetting, memoryStepsOf, seenScreenLines } from './appRunSetup.js'
export { appPartialSummary, itemIdsOfLostCategories } from './itemRun.js'
export type { AppRunnerDeps } from './runnerShared.js'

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
  const endMemoryWatch = watchServerMemory(ctx.run.id)
  let progress: Progress
  try {
    progress = await checkItems(ctx, setup, checked, await memoryOf(ctx, platform))
  } finally {
    await endMemoryWatch()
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
