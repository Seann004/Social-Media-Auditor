import type { Browser } from 'playwright'
import { executeAudit } from './appAudit.js'
import { endAudit } from './appAuditEnd.js'
import { StoreAway } from './appAuditStore.js'
import { executeCollect } from './appCollect.js'
import { executeAppRun } from './appRunner.js'
import { assessBatch as defaultAssessBatch, type AssessItem } from './assess.js'
import { getBrowser } from './browser.js'
import { capturePages } from './capture.js'
import { ASSESS_CONCURRENCY, MAX_TOKENS_PER_RUN, RUN_UPDATE_RETRY_DELAYS_MS } from './config.js'
import { copyToTwins, dropTwins, planDuplicates, readDuplicateGroups } from './duplicateItems.js'
import { captureHighlights } from './highlight.js'
import { relevantFailedPages } from './failedPages.js'
import { createGithubFetcher, type GithubFetcher } from './repoFetch.js'
import { executeRepoRun } from './repoRunner.js'
import { createRobotsChecker } from './robots.js'
import { pickedItems } from './itemRun.js'
import { planCategories, unfinishedCategories, type Category } from './runPlan.js'
import { assessAndStore, type BatchContext, type TokenMeter } from './runnerAssess.js'
import { runTimeoutMsOf } from './runStart.js'
import { capturePhase } from './runnerCapture.js'
import { autoMatchAnswers, carryForward, partialSummary, type StopReason } from './runnerFinish.js'
import {
  categoryKey,
  createMeter,
  isGroqLimit,
  isRunGone,
  loadChecklist,
  logRunProblem,
  readRunReliably,
  RunAbortedError,
  RunFailure,
  RunGoneError,
  safeMessage,
  updateRun,
  updateRunReliably,
  type JobEnd,
  type ResolvedDeps,
  type RunCtx,
  type RunHandle,
  type RunnerDeps,
} from './runnerShared.js'
import type { AppRepository } from './appRepository.js'
import type { RepoRepository } from './repoRepository.js'
import type { EvidenceRepository } from './repository.js'
import type { CapturedPage, EvidenceRun, Suggestion } from './types.js'
import type { UrlGuard } from './urlGuard.js'

export type { RunnerDeps } from './runnerShared.js'

const GENERIC_FAILURE = 'The run stopped unexpectedly. Start it again, or contact the project owner if it keeps happening.'
const NO_PAGE_READ = 'No page could be read: every page needed a login, was blocked, or returned an error.'
const PAGES_NOT_SAVED = 'The pages were captured but could not be saved, so there was nothing to assess. Start the run again.'
const OUT_OF_TIME_NO_PAGE = 'The run ran out of time before any page could be read.'

interface Progress {
  done: number
  unassessed: string[]
  stop: StopReason | null
  created: Suggestion[]
}

const defaultFetcher = (guard: UrlGuard, signal: AbortSignal): GithubFetcher => createGithubFetcher({ guard, signal })

/** What can be asked of a job from outside. */
interface Job {
  letGo(): void
  stop(): void
}

/** The runs this server is working on. Replaced, never changed in place. */
let jobs: ReadonlyMap<string, Job> = new Map()

/**
 * Lets go of a run that was ended elsewhere while this server works on it. Its job stops and writes nothing more
 * about the run. It still puts back the settings it changed in the app, and keeps the sign-ins of its accounts.
 */
export function abandonRun(runId: string): void {
  jobs.get(runId)?.letGo()
}

/**
 * Stops an audit that this server is working on, as a person asked: it puts back what it changed in the app, and ends with the
 * answers it has. False when nobody works on it here.
 */
export function stopRun(runId: string): boolean {
  const job = jobs.get(runId)
  job?.stop()
  return job !== undefined
}

/** What a job writes about its run, in any of its stores. */
const RUN_WRITES: ReadonlySet<PropertyKey> = new Set<keyof EvidenceRepository | keyof AppRepository | keyof RepoRepository>([
  'updateRun', 'addPage', 'addPassages', 'addSuggestion', 'removeSuggestion', 'addDecision', 'addStep', 'saveSnapshot', 'addPieces',
])

/** A store as one job sees it: once the job was let go, its run is gone, as after the run's project was deleted. */
function storeOfJob<T extends object>(store: T, isLetGo: () => boolean): T {
  return new Proxy(store, {
    get(target, name) {
      if (isLetGo() && name === 'getRun') return async () => null
      if (isLetGo() && RUN_WRITES.has(name)) return () => Promise.reject(new RunGoneError())
      return Reflect.get(target, name)
    },
  })
}

function resolve(deps: RunnerDeps, isLetGo: () => boolean): ResolvedDeps {
  return {
    repo: storeOfJob(deps.repo, isLetGo),
    screenshots: deps.screenshots,
    audit: deps.audit,
    guard: deps.guard,
    apiKey: deps.apiKey,
    model: deps.model,
    browserProvider: deps.browserProvider ?? getBrowser,
    capture: deps.capture ?? capturePages,
    highlights: deps.highlights ?? captureHighlights,
    assessBatch: deps.assessBatch ?? defaultAssessBatch,
    retryDelaysMs: deps.retryDelaysMs ?? RUN_UPDATE_RETRY_DELAYS_MS,
    app: deps.app ? { ...deps.app, appRepo: storeOfJob(deps.app.appRepo, isLetGo) } : null,
    embedder: deps.embedder ?? null,
    code: deps.code ? { repoRepo: storeOfJob(deps.code.repoRepo, isLetGo), fetcher: deps.code.fetcher ?? defaultFetcher } : null,
    queue: deps.queue ?? null,
    now: deps.now ?? Date.now,
  }
}

/** Which categories this run assesses: all of them, or for a re-assess of the unfinished, those still to do. */
async function categoriesToAssess(ctx: RunCtx, items: AssessItem[]): Promise<Category[]> {
  const isReassess = ctx.run.capturedInRunId !== ctx.run.id
  if (!isReassess || ctx.run.scope !== 'unfinished') return planCategories(items)
  return unfinishedCategories(ctx.deps.repo, ctx.run, items, async (err) => {
    if (await isRunGone(ctx)) throw new RunGoneError()
    logRunProblem(ctx, 'Could not read the earlier suggestions, so every category is assessed again', err)
  })
}

function stopBefore(ctx: RunCtx, tokensUsed: number): StopReason | null {
  if (ctx.signal.aborted) return 'timeout'
  return tokensUsed >= MAX_TOKENS_PER_RUN ? 'tokens' : null
}

/** What a failed batch means: a limit stops the run, a timeout too, anything else costs only its category. */
async function stopForFailure(ctx: RunCtx, err: unknown): Promise<StopReason | null> {
  if (err instanceof RunGoneError) throw err
  if (err instanceof RunAbortedError || ctx.signal.aborted) return 'timeout'
  if (isGroqLimit(err)) return 'limit'
  if (await isRunGone(ctx)) throw new RunGoneError()
  logRunProblem(ctx, 'A category could not be assessed', err)
  return null
}

async function assessCategory(ctx: RunCtx, category: Category, batch: BatchContext, meter: TokenMeter, progress: Progress): Promise<void> {
  let complete = true
  for (const items of category.batches) {
    progress.stop ??= stopBefore(ctx, meter.used())
    if (progress.stop) {
      complete = false
      break
    }
    try {
      const outcome = await assessAndStore(ctx, items, batch, meter)
      progress.created.push(...outcome.created)
      if (outcome.unassessed > 0) complete = false
    } catch (err) {
      complete = false
      progress.stop ??= await stopForFailure(ctx, err)
      break
    }
  }
  if (complete) progress.done += 1
  else progress.unassessed.push(category.key)
  await updateRun(ctx, { categoriesDone: progress.done, tokensUsed: meter.used() })
}

/**
 * Assesses the categories, EVIDENCE_CONCURRENCY at a time (a category's own batches stay in order).
 * A stop (limit, budget, timeout) set by one category makes the others stop before their next batch.
 */
async function assessCategories(ctx: RunCtx, categories: Category[], batch: BatchContext, meter: TokenMeter): Promise<Progress> {
  const progress: Progress = { done: 0, unassessed: [], stop: null, created: [] }
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < categories.length) await assessCategory(ctx, categories[next++], batch, meter, progress)
  }
  await Promise.all(Array.from({ length: Math.min(ASSESS_CONCURRENCY, categories.length) }, worker))
  // Categories finish in any order; keep the checklist's.
  const order = new Map(categories.map((c, at) => [c.key, at]))
  progress.unassessed.sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0))
  return progress
}

/** Failed pages that count towards the "inaccessible" flag; see relevantFailedPages. */
async function failedPagesOf(ctx: RunCtx, pages: CapturedPage[]): Promise<BatchContext['failedPages']> {
  let startUrls: string[] | null = null
  try {
    startUrls = (await ctx.deps.repo.getSource(ctx.run.projectId))?.startUrls ?? null
  } catch (err) {
    logRunProblem(ctx, 'Could not read the start links, so every failed page counts', err)
  }
  return relevantFailedPages(pages, startUrls)
}

async function execute(ctx: RunCtx): Promise<void> {
  const isCapture = ctx.run.capturedInRunId === ctx.run.id
  await updateRun(ctx, {
    status: isCapture ? 'capturing' : 'assessing',
    startedAt: new Date().toISOString(),
    model: ctx.deps.model,
  })

  let pages: CapturedPage[]
  let readableReported = 0
  if (isCapture) {
    const captured = await capturePhase(ctx)
    pages = captured.pages
    readableReported = captured.readableReported
  } else {
    pages = await ctx.deps.repo.listPages(ctx.run.capturedInRunId)
  }
  if (!pages.some((p) => p.accessStatus === 'ok')) {
    if (readableReported > 0) throw new RunFailure(PAGES_NOT_SAVED)
    throw new RunFailure(ctx.signal.aborted ? OUT_OF_TIME_NO_PAGE : NO_PAGE_READ)
  }
  await updateRun(ctx, { status: 'assessing', pagesTotal: pages.length, pagesDone: pages.length })

  const { items, platform } = await loadChecklist(ctx)
  // One that names its items is an auditor's own part of a divided checklist.
  const isPart = ctx.run.checkedItemIds.length > 0
  const checked = isPart ? pickedItems(items, ctx.run.checkedItemIds) : items
  // Items linked as the same requirement are assessed once. A re-assess of the unfinished plans from the earlier run, so it keeps every item.
  const wholePlan = isCapture || ctx.run.scope !== 'unfinished'
  const duplicates = planDuplicates(checked, wholePlan ? await readDuplicateGroups(ctx) : [])
  const categories = dropTwins(await categoriesToAssess(ctx, checked), duplicates.twinIds)
  await updateRun(ctx, { categoriesTotal: categories.length })

  const batch: BatchContext = {
    platform,
    pages: new Map(pages.map((p) => [p.id, p])),
    failedPages: await failedPagesOf(ctx, pages),
  }
  const meter = createMeter()
  const progress = await assessCategories(ctx, categories, batch, meter)
  const copies = await copyToTwins(ctx, duplicates, progress.created)
  progress.created.push(...copies.created)
  for (const twin of copies.missing) {
    const key = categoryKey(twin)
    if (!progress.unassessed.includes(key)) progress.unassessed.push(key)
  }

  const notKept = isCapture && !isPart ? [] : await carryForward(ctx, items, new Set(progress.created.map((s) => s.itemId)), { anyCapture: isPart })
  const unassessed = [...progress.unassessed, ...notKept.filter((key) => !progress.unassessed.includes(key))]
  await autoMatchAnswers(ctx, progress.created)

  await updateRunReliably(ctx, {
    status: unassessed.length === 0 ? 'completed' : 'partial',
    unassessedCategories: unassessed,
    categoriesDone: progress.done,
    tokensUsed: meter.used(),
    error: unassessed.length === 0 ? null : partialSummary(progress.stop, unassessed.length, notKept.length),
    finishedAt: new Date().toISOString(),
  })
}

async function fail(ctx: RunHandle, message: string): Promise<void> {
  await updateRunReliably(ctx, { status: 'failed', error: message, finishedAt: new Date().toISOString() })
}

async function endAfterCrash(ctx: RunCtx, err: unknown): Promise<void> {
  if (err instanceof RunGoneError) return
  if (err instanceof RunFailure) return fail(ctx, err.message)
  console.error(`[evidence] Run ${ctx.run.id} failed unexpectedly:`, safeMessage(err, ctx.deps.apiKey))
  return fail(ctx, GENERIC_FAILURE)
}

/** Without a permission on record, robots.txt applies to a pages run. An app run or a repo run reads neither. */
async function robotsGranted(run: EvidenceRun, deps: ResolvedDeps): Promise<boolean> {
  if (run.source === 'app' || run.source === 'repo') return true
  try {
    return (await deps.repo.getPermission(run.projectId))?.granted === true
  } catch (err) {
    logRunProblem({ run, deps }, 'Could not read the permission, so robots.txt is respected', err)
    return false
  }
}

async function startContext(run: EvidenceRun, deps: ResolvedDeps, signal: AbortSignal, stopRequested: () => boolean): Promise<RunCtx> {
  const granted = await robotsGranted(run, deps)
  let started: Promise<Browser> | null = null
  return {
    run,
    deps,
    signal,
    robots: granted ? null : createRobotsChecker(deps.guard),
    browser: () => (started ??= deps.browserProvider()),
    stopRequested,
  }
}

/** Reads the run. One that cannot be read stays as it is: this server's keeper finds it silent and takes it up again. Null when there is nothing to run. */
async function readRun(runId: string, deps: ResolvedDeps): Promise<EvidenceRun | null> {
  try {
    return await readRunReliably(deps, runId)
  } catch (err) {
    logRunProblem({ run: { id: runId }, deps }, 'Could not read the run, so it is taken up again later', err)
    return null
  }
}

/** Does a run's work, which its kind and source decide. */
async function work(ctx: RunCtx): Promise<JobEnd> {
  const { kind, source } = ctx.run
  if (kind === 'collect') return executeCollect(ctx)
  if (kind === 'audit') return executeAudit(ctx)
  await (source === 'app' ? executeAppRun(ctx) : source === 'repo' ? executeRepoRun(ctx) : execute(ctx))
  return 'over'
}

/**
 * Runs one evidence job: capture (or reuse the pages of an earlier run), then assess category by
 * category, store suggestions, and end the run as completed, partial or failed. An app run goes to
 * executeAppRun instead, a repo run to executeRepoRun, a run that saves an app's screens to
 * executeCollect, and an audit of a whole checklist to executeAudit; these two work in turns. It
 * never changes an answer or the score, and it never rejects: whatever goes wrong ends up on the run.
 */
export async function runEvidenceJob(runId: string, deps: RunnerDeps): Promise<void> {
  const controller = new AbortController()
  let isLetGo = false
  let isStopped = false
  const job: Job = {
    letGo() {
      isLetGo = true
      controller.abort()
    },
    stop() {
      isStopped = true
      controller.abort()
    },
  }
  const resolved = resolve(deps, () => isLetGo)
  let timer: ReturnType<typeof setTimeout> | undefined
  let ctx: RunCtx | null = null
  let end: JobEnd = 'over'
  jobs = new Map(jobs).set(runId, job)
  try {
    const run = await readRun(runId, resolved)
    if (!run) return
    // A run failed as lost, or already taken by a job, stays as it is.
    if (run.status !== 'queued') return
    // The run's own time starts once it is known which kind of run it is.
    timer = setTimeout(() => controller.abort(), deps.runTimeoutMs ?? runTimeoutMsOf(run))
    ctx = await startContext(run, resolved, controller.signal, () => isStopped)
    end = await work(ctx)
  } catch (err) {
    try {
      if (ctx) await endAfterCrash(ctx, err)
      else if (!(err instanceof RunGoneError)) console.error(`[evidence] Run ${runId} could not start:`, safeMessage(err, deps.apiKey))
    } catch (secondary) {
      if (!(secondary instanceof RunGoneError)) {
        console.error(`[evidence] Run ${runId} could not be ended:`, safeMessage(secondary, deps.apiKey))
      }
    }
  } finally {
    clearTimeout(timer)
    // A run that went back to the queue may already have its next job.
    if (jobs.get(runId) === job) jobs = new Map([...jobs].filter(([id]) => id !== runId))
  }
  // Last of all, so that its next turn meets nothing of this one.
  if (end === 'again') resolved.queue?.enqueue(runId)
  if (end === 'later') await endIfStopped(runId, deps, resolved)
}

/** Ends an audit that was asked to stop while it began to wait: whoever asked left that to the job, which looked no more. Never rejects. */
async function endIfStopped(runId: string, deps: RunnerDeps, resolved: ResolvedDeps): Promise<void> {
  const run = await readRun(runId, resolved)
  if (run !== null && run.kind === 'audit' && run.stopRequestedAt !== null && run.finishedAt === null) await endAuditNow(run, deps, 'stopped')
}

/**
 * Ends an audit that nobody is working on, with the answers it has: one that was stopped while it waited, or whose server is gone.
 * It is this server's from then on. One that somebody worked on meanwhile is left to them. Never rejects.
 */
export async function endAuditNow(run: EvidenceRun, deps: RunnerDeps, stop: 'stopped' | 'lost'): Promise<void> {
  const resolved = resolve(deps, () => false)
  const taken = { server: deps.server ?? run.server, status: 'assessing', lastSeenAt: new Date(resolved.now()).toISOString(), resumeAfter: null } as const
  try {
    if (!(await resolved.repo.claimRun(run.id, run.lastSeenAt, taken))) return
    await endAudit(await startContext({ ...run, ...taken }, resolved, new AbortController().signal, () => false), stop)
  } catch (err) {
    if (err instanceof RunGoneError) return
    // This server's keeper finds it silent then, and takes it up.
    logRunProblem({ run, deps: resolved }, 'Could not end an audit', err instanceof StoreAway ? (err.cause ?? err) : err)
  }
}
