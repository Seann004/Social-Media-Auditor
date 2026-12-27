/**
 * Saves an app's screens, for the audits that read them instead of opening the app: for each connected account every settings
 * section and the main pages, then the app's help pages. No AI is asked.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { leftChangedLine, type CheckOutcome } from './appCheck.js'
import { plainNameOf, signInOffers } from './appConnection.js'
import { isInAppScope } from './appGuard.js'
import { isHelpName, type HelpLink } from './appHelpLinks.js'
import { readHelpPages } from './appHelpPages.js'
import type { AppRepository } from './appRepository.js'
import { checkInApp, closeCheckSetup, configuredApp, openCheckSetup, putBack, recordHelpRead, setupOf, type CheckSetup } from './appRunSetup.js'
import { addressOpens, DESTRUCTIVE_ACTION, GENERIC_LINK, SWEEP_SKIP } from './appSafety.js'
import { decodeSafely, handleName, mentionsOf, parseUrl, plain } from './appSafetyText.js'
import { LOGIN_PATH } from './appSafetyWords.js'
import { signInWindowOfProject } from './appSignInLive.js'
import { unusableReason } from './appSignInWatch.js'
import { isFullSweep, pathOf } from './appSteps.js'
import type { AppElement, AppSource, AppStep, AppView, TestAccount } from './appTypes.js'
import type { AssessItem } from './assess.js'
import {
  APP_MAX_TOKENS_PER_RUN,
  COLLECT_BLOCK_WAIT_MS,
  COLLECT_MAX_HELP_PAGES,
  COLLECT_MAX_MAIN_PAGES,
  COLLECT_MAX_SECTIONS,
  COLLECT_MAX_TRIES,
  COLLECT_WINDOW_HEIGHT,
} from './config.js'
import { agentAccountOf } from './loginKind.js'
import {
  createMeter,
  endIfRunGone,
  isSittingOver,
  loadChecklist,
  logRunProblem,
  RunGoneError,
  updateRun,
  updateRunReliably,
  type JobEnd,
  type RunCtx,
} from './runnerShared.js'
import type { EvidenceRun } from './types.js'

/** The key of the help pages in `tries` and `notes`, beside the accounts' ids. */
const HELP = 'help'

const NOTHING_SAVED = 'No screen of the app could be saved.'
const NOBODY_CONNECTED = 'No test account is connected.'
const HELP_CUT_OFF = 'Reading the help pages was cut off twice.'
const HELP_TOO_LONG = 'Reading the help pages took too long, so some are missing.'
const cutOffTwice = (label: string): string => `${label}: Saving its screens was cut off twice.`
const tookTooLong = (label: string): string => `${label}: Saving its screens took too long, so some are missing.`
const notAllSettings = (label: string): string => `${label}: Its settings couldn't all be opened.`

/** How far a run has come: kept on the run, so that it goes on after a restart or another run's turn. */
export interface CollectState {
  /** The accounts whose walk is over, by id. */
  walked: string[]
  /** The account whose walk was going on when this was written. */
  walking: string | null
  /** How often the walk of an account, or the reading of the help pages (HELP), was started and never ended. */
  tries: Record<string, number>
  /** The settings sections opened, per account, as a check hands them on (sweptSettings). */
  swept: string[]
  helpLinks: HelpLink[]
  helpRead: boolean
  /** Why the walk of an account (or HELP) stopped early, as a sentence. */
  notes: Record<string, string>
  /** Whose screens they are, per account (see markOf). */
  marks: Record<string, string>
}

const EMPTY_STATE: CollectState = { walked: [], walking: null, tries: {}, swept: [], helpLinks: [], helpRead: false, notes: {}, marks: {} }

const stateSchema = z.object({
  walked: z.array(z.string()),
  walking: z.string().nullable(),
  tries: z.record(z.string(), z.number()),
  swept: z.array(z.string()),
  helpLinks: z.array(z.object({ name: z.string(), url: z.string() })),
  helpRead: z.boolean(),
  notes: z.record(z.string(), z.string()),
  marks: z.record(z.string(), z.string()),
})

/** The progress a run has kept. One that can't be read starts again: its pages are saved once more, which harms nothing. */
export function collectStateOf(run: Pick<EvidenceRun, 'jobState'>): CollectState {
  const kept = stateSchema.safeParse(run.jobState)
  return kept.success ? kept.data : EMPTY_STATE
}

const MARK_LENGTH = 16

/**
 * A mark of the login and the app that screens were saved from. An account given another login or age, or another app address, has
 * another mark, so its older screens are never taken for its own.
 */
export function markOf({ id, loginName, ageGroup, age }: Pick<TestAccount, 'id' | 'loginName' | 'ageGroup' | 'age'>, { appUrl }: Pick<AppSource, 'appUrl'>): string {
  const site = parseUrl(appUrl)?.host.replace(/^www\./, '') ?? appUrl
  return createHash('sha256').update(JSON.stringify([id, loginName, ageGroup, age, site])).digest('hex').slice(0, MARK_LENGTH)
}

/** The app and the account whose pages are looked at. */
export interface MainPagesApp {
  appUrl: string
  /** The account's own names in the app. */
  handles: readonly string[]
}

/** Whether a link leads to another person's page: its name or its address holds an @name that isn't the account's own. */
function isSomebodys(name: string, url: URL, handles: readonly string[]): boolean {
  const own = new Set(handles.map(handleName))
  const inPath = url.pathname.split('/').map(decodeSafely).filter((segment) => segment.startsWith('@')).map(handleName)
  return [...mentionsOf(name), ...inPath].some((somebody) => somebody === null || !own.has(somebody))
}

/** Whether a link may lead to a main page: never to a log-in, a log-out, another person or site, or a page that is read elsewhere. */
function mayBeMainPage(el: AppElement, url: URL, at: AppView, app: MainPagesApp): boolean {
  if (!isInAppScope(url.href, app.appUrl, [])) return false
  if (url.pathname === '/' || url.pathname === pathOf(app.appUrl) || LOGIN_PATH.test(url.pathname)) return false
  if (SWEEP_SKIP.test(el.name) || SWEEP_SKIP.test(url.pathname) || DESTRUCTIVE_ACTION.test(plain(el.name)) || !addressOpens(url.href, at.url)) return false
  if (GENERIC_LINK.test(el.name) || isHelpName(el.name) || signInOffers(at).includes(plainNameOf(el))) return false
  return !isSomebodys(el.name, url, app.handles)
}

/**
 * The app's main pages, by address: those at least two of the pages link to, as an app's menu does, in the order first seen.
 * `opened`: the paths the account's walk has opened already.
 */
export function mainPagesOf(views: readonly AppView[], opened: ReadonlySet<string>, app: MainPagesApp, max: number = COLLECT_MAX_MAIN_PAGES): string[] {
  const links = new Map<string, { url: string; on: Set<string> }>()
  for (const at of views) {
    for (const el of at.elements) {
      const url = el.href === null ? null : parseUrl(el.href, at.url)
      if (url === null || opened.has(url.pathname) || !mayBeMainPage(el, url, at, app)) continue
      const link = links.get(url.pathname) ?? { url: url.href, on: new Set() }
      link.on.add(pathOf(at.url))
      links.set(url.pathname, link)
    }
  }
  return [...links.values()].filter(({ on }) => on.size >= 2).map(({ url }) => url).slice(0, max)
}

const without = <T>(record: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key))

async function saveState(ctx: RunCtx, state: CollectState): Promise<CollectState> {
  await updateRunReliably(ctx, { jobState: { ...state } })
  return state
}

const stepsOf = (ctx: RunCtx, appRepo: AppRepository): Promise<AppStep[]> => appRepo.listSteps(ctx.run.id)
/** Positions go on over all accounts and turns of the run. `steps`: in position order. */
const nextPosition = (steps: readonly AppStep[]): number => (steps.at(-1)?.position ?? 0) + 1
/** Whether the step shows a page of the app, and not one that stopped the walk. */
export const isScreenSaved = (step: AppStep): boolean => step.pageId !== null && step.outcome === 'done'

/** The next account to open: a connected one whose walk isn't over, and that nobody signs in at the moment. */
async function nextAccount(ctx: RunCtx, appRepo: AppRepository, { walked }: CollectState): Promise<TestAccount | null> {
  const app = await setupOf(ctx, appRepo)
  if (app === null) return null
  const window = signInWindowOfProject(app.source.projectId)
  const signingIn = window === null || window.isLeft() ? null : window.accountId
  return app.accounts.find((a) => a.connection === 'connected' && !walked.includes(a.id) && a.id !== signingIn) ?? null
}

/** The set-up as one account's walk uses it. Nobody is waited for at a bot check. */
function setupFor(setup: CheckSetup, who: TestAccount): CheckSetup {
  const { blockWait } = setup.checkDeps
  const waits = blockWait && { ...blockWait, maxMs: Math.min(blockWait.maxMs, COLLECT_BLOCK_WAIT_MS), where: 'nobody' as const }
  return {
    ...setup,
    agents: [agentAccountOf(who)],
    connected: new Set([who.id]),
    checkDeps: { ...setup.checkDeps, tourMaxSections: COLLECT_MAX_SECTIONS, blockWait: waits },
  }
}

/** Opens every settings section of the account, then the app's main pages, and saves each page it reads. */
async function walk(ctx: RunCtx, setup: CheckSetup, who: TestAccount): Promise<CheckOutcome> {
  const firstPosition = nextPosition(await stepsOf(ctx, setup.appRepo))
  // One account's pages at a time, and with the sign-in it has now.
  await setup.pool.renew([who])
  let views: readonly AppView[] = []
  const { outcome } = await checkInApp(ctx, setup, {
    item: null,
    leftChanged: [],
    help: null,
    seenScreens: [],
    sweptSettings: new Set(),
    tour: true,
    mustBeSignedIn: true,
    firstPosition,
    onView: (view) => {
      views = [...views, view]
    },
    pagesAfterWalk: (opened) => mainPagesOf(views, opened, { appUrl: setup.source.appUrl, handles: who.handles }),
  })
  return outcome
}

/** Why an account's walk isn't complete, as a sentence, or null when it is. */
function whyIncomplete({ pool }: CheckSetup, { id, label }: TestAccount, outcome: CheckOutcome): string | null {
  if (outcome.stoppedBy !== null) return `${label}: ${outcome.stoppedBy.detail}`
  const { unusable } = pool.stateOf(id)
  if (unusable !== null) return `${unusableReason(label, unusable)}.`
  if (outcome.stop !== null) return tookTooLong(label)
  return outcome.steps.some(isFullSweep) ? null : notAllSettings(label)
}

/**
 * Saves the screens of one account, and gives the run's progress after it. One that was started twice and never ended is left.
 * `isFirst`: nothing else was done in this turn, so an account that the turn's time wasn't enough for isn't started again.
 */
export async function collectAccount(ctx: RunCtx, setup: CheckSetup, who: TestAccount, state: CollectState, isFirst: boolean): Promise<CollectState> {
  const tried = state.tries[who.id] ?? 0
  const left = { walked: [...state.walked, who.id], walking: null, tries: without(state.tries, who.id) }
  if (tried >= COLLECT_MAX_TRIES) return saveState(ctx, { ...state, ...left, notes: { ...state.notes, [who.id]: cutOffTwice(who.label) } })

  const started: CollectState = {
    ...state,
    walking: who.id,
    tries: { ...state.tries, [who.id]: tried + 1 },
    notes: without(state.notes, who.id),
    marks: { ...state.marks, [who.id]: markOf(who, setup.source) },
  }
  await saveState(ctx, started)
  const own = setupFor(setup, who)
  let outcome: CheckOutcome | null = null
  try {
    outcome = await walk(ctx, own, who)
  } catch (err) {
    if (err instanceof RunGoneError) throw err
    await endIfRunGone(ctx)
    logRunProblem(ctx, `Could not finish saving the screens of ${who.label}`, err)
  } finally {
    await putBack(ctx, own, null, who.id)
  }
  const isCutOff = outcome === null || (outcome.stop !== null && !isFirst && tried + 1 < COLLECT_MAX_TRIES)
  if (outcome === null || isCutOff) return saveState(ctx, { ...started, walking: null })

  const why = whyIncomplete(own, who, outcome)
  // One that needs a person isn't done with: reconnected while the run goes on, it is opened again.
  const needsPerson = (await setup.appRepo.getTestAccount(who.id))?.connection === 'needs_reconnect'
  const links = [...state.helpLinks, ...outcome.helpLinks]
  return saveState(ctx, {
    ...started,
    ...left,
    walked: needsPerson ? state.walked : left.walked,
    swept: [...new Set([...state.swept, ...outcome.sweptSettings])],
    helpLinks: links.filter((link, at) => links.findIndex(({ url }) => url === link.url) === at),
    notes: why === null ? started.notes : { ...started.notes, [who.id]: why },
  })
}

/** Reads the help, safety and policy pages that the accounts' pages linked to and that fit the checklist, and records which. */
export async function collectHelpPages(ctx: RunCtx, appRepo: AppRepository, links: readonly HelpLink[], items: AssessItem[]): Promise<void> {
  const app = await setupOf(ctx, appRepo)
  if (app === null) return
  const reading = await readHelpPages(ctx, { links: [...links], appUrl: app.source.appUrl, items, alreadyRead: new Set(), pagesLeft: COLLECT_MAX_HELP_PAGES })
  await recordHelpRead(ctx, appRepo, reading, { itemId: null, position: nextPosition(await stepsOf(ctx, appRepo)) })
}

/** The help pages as one more piece of work of the run, under the same rules as an account's walk. */
async function collectHelp(ctx: RunCtx, appRepo: AppRepository, state: CollectState, items: AssessItem[], isFirst: boolean): Promise<CollectState> {
  const tried = state.tries[HELP] ?? 0
  const over = { ...state, helpRead: true, tries: without(state.tries, HELP) }
  if (tried >= COLLECT_MAX_TRIES) return saveState(ctx, { ...over, notes: { ...state.notes, [HELP]: HELP_CUT_OFF } })
  const started = await saveState(ctx, { ...state, tries: { ...state.tries, [HELP]: tried + 1 } })
  await collectHelpPages(ctx, appRepo, state.helpLinks, items)
  if (!ctx.signal.aborted) return saveState(ctx, over)
  return isFirst || tried + 1 >= COLLECT_MAX_TRIES ? saveState(ctx, { ...over, notes: { ...state.notes, [HELP]: HELP_TOO_LONG } }) : started
}

/** Puts back what a turn that was cut off left changed. An account that isn't connected any more can't be opened for it. */
async function putBackLeftOver(ctx: RunCtx, appRepo: AppRepository, openApp: () => Promise<CheckSetup>): Promise<void> {
  const left = await appRepo.listChanges(ctx.run.id, { unrestoredOnly: true })
  if (left.length === 0) return
  const accounts = (await setupOf(ctx, appRepo))?.accounts ?? []
  const changed = accounts.filter((a) => a.connection === 'connected' && left.some((c) => c.accountId === a.id))
  if (changed.length === 0) return
  const setup = await openApp()
  for (const { id, label } of changed) {
    try {
      await setup.pool.open(id)
    } catch (err) {
      logRunProblem(ctx, `Could not open ${label} to put its settings back`, err)
    }
  }
  await putBack(ctx, setup, null)
}

/** One turn: account after account, then the help pages, until nothing is left or it is another run's turn. */
async function takeTurn(ctx: RunCtx, appRepo: AppRepository, since: number): Promise<{ state: CollectState; end: JobEnd }> {
  const { items, platform } = await loadChecklist(ctx)
  let setup = null as CheckSetup | null
  // Opened when the first account is: nothing else here needs a browser with accounts.
  const openApp = async (): Promise<CheckSetup> => {
    setup ??= await openCheckSetup(ctx, { platform, items, runCap: APP_MAX_TOKENS_PER_RUN, meter: createMeter(), windowHeight: COLLECT_WINDOW_HEIGHT })
    return setup
  }
  let state = collectStateOf(ctx.run)
  try {
    await putBackLeftOver(ctx, appRepo, openApp)
    for (let isFirst = true; ; isFirst = false) {
      // Read again each time: somebody may have connected another account meanwhile.
      const who = await nextAccount(ctx, appRepo, state)
      if (who === null && (state.helpRead || !(await stepsOf(ctx, appRepo)).some(isScreenSaved))) return { state, end: 'over' }
      if (!isFirst && (ctx.signal.aborted || isSittingOver(ctx, since))) return { state, end: 'again' }
      state = who === null ? await collectHelp(ctx, appRepo, state, items, isFirst) : await collectAccount(ctx, await openApp(), who, state, isFirst)
    }
  } finally {
    if (setup !== null) await closeCheckSetup(ctx, setup)
  }
}

/** The settings that the run changed and couldn't put back, a sentence each. */
async function leftChangedOf(ctx: RunCtx, appRepo: AppRepository): Promise<string[]> {
  const left = await appRepo.listChanges(ctx.run.id, { unrestoredOnly: true })
  return left.map((change) => `${leftChangedLine(change)} and couldn't be put back.`)
}

/** Ends the run: as failed when it saved no screen, and as partial when something is missing or stayed changed, which its error says. */
async function endCollect(ctx: RunCtx, appRepo: AppRepository, state: CollectState): Promise<void> {
  const notes = [...Object.values(state.notes), ...(await leftChangedOf(ctx, appRepo))]
  const isAnySaved = (await stepsOf(ctx, appRepo)).some(isScreenSaved)
  const nothing = [NOTHING_SAVED, ...(notes.length === 0 ? [NOBODY_CONNECTED] : notes)]
  const sentences = isAnySaved ? notes : nothing
  await updateRunReliably(ctx, {
    status: !isAnySaved ? 'failed' : notes.length > 0 ? 'partial' : 'completed',
    error: sentences.length === 0 ? null : sentences.join(' '),
    finishedAt: new Date().toISOString(),
  })
}

/**
 * Saves the app's screens for the project, one turn's worth: every connected account's settings and main pages, then the help
 * pages. What is done is kept on the run, so the next turn goes on from there, also after a restart.
 */
export async function executeCollect(ctx: RunCtx): Promise<JobEnd> {
  const since = ctx.deps.now()
  await updateRun(ctx, { status: 'capturing', startedAt: ctx.run.startedAt ?? new Date().toISOString() })
  const { appRepo } = configuredApp(ctx)
  const { state, end } = await takeTurn(ctx, appRepo, since)
  if (end === 'again') await updateRunReliably(ctx, { status: 'queued' })
  else await endCollect(ctx, appRepo, state)
  return end
}
