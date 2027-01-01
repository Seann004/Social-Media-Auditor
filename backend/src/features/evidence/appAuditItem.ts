/**
 * One item of an audit of the whole checklist: judged from the app's saved screens, looked for in the app itself when those
 * leave it open, and stored, with the reason when it couldn't be looked for.
 */
import { visitTokenLimit } from './appBudget.js'
import type { CheckOutcome } from './appCheck.js'
import { isScreenSaved, nextPosition } from './appCollect.js'
import type { HelpPages } from './appHelpPages.js'
import { groupByPage, liveHighlighter, type Judgement } from './appJudge.js'
import { pickSavedScreens, savedScreensOf, stepsOfWalks, type SavedScreens } from './appLibrary.js'
import { appMapOf, type AppMap } from './appMap.js'
import { withOtherVisits } from './appVersions.js'
import type { AppRepository } from './appRepository.js'
import { changedAccountsOf, checkInApp, helpPagesOf, memoryStepsOf, pagesOf, putBack, restApp, seenScreenLines, withNobodyWaiting, type CheckSetup } from './appRunSetup.js'
import { TIME_LIMIT_REASON } from './appSafetyBlock.js'
import type { ProjectSetup } from './appSharedSetup.js'
import { isFullSweep } from './appSteps.js'
import type { AgentAccount, AppChange, AppStep, TestAccount } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { APP_SEEN_SCREENS_LINES, AUDIT_MAX_VISITS, AUDIT_VISIT_TIMEOUT_MS, SCREENS_FRESH_MS } from './config.js'
import type { ItemKind } from './itemKinds.js'
import { judgeOrStop } from './itemRun.js'
import { agentAccountOf } from './loginKind.js'
import { answerFromMap, type MapAnswerInput } from './mapAnswer.js'
import { storeSuggestion, type TokenMeter } from './runnerAssess.js'
import { copyOf, type StopReason } from './runnerFinish.js'
import { endIfRunGone, logRunProblem, type RunCtx } from './runnerShared.js'
import type { Passage, Suggestion } from './types.js'

const NOT_IN_USE = "it isn't in use in this audit at the moment"

const IN_DOCUMENTS = "This needs the provider's own records, which the app doesn't show."
const IN_CODE = "This shows in the app's code, not in the app."
const NOWHERE = 'Nothing SafetyAudit can open would show this.'
const NOBODY_CONNECTED = "No test account was connected, so this wasn't looked for in the app."
const ALL_STOPPED = 'The app stopped the test accounts before this could be looked for.'
const UNREADABLE = "The app's pages couldn't be read, so this wasn't looked for in the app."
const CUT_OFF_TWICE = 'Two visits to look for this were cut off.'
const SERVER_STOPPED = "The server stopped several times while the app was open, so this wasn't looked for."

/** What an audit knows of the app: its saved screens, and what the audit's own visits added. */
export interface AuditMemory {
  platform: string
  screens: SavedScreens
  /** The settings sections that no visit needs to open again, as a check takes them (sweptSettings). */
  swept: ReadonlySet<string>
  /** The steps of this audit's visits whose screens other items are judged from too. */
  visited: readonly AppStep[]
  /** Every step of those visits in which the AI typed or chose something: its own words are no proof, on whatever screen they show. */
  typed: readonly AppStep[]
  /** The text of each of these screens, by page. */
  passages: ReadonlyMap<string, readonly Passage[]>
  help: HelpPages | undefined
  accounts: AgentAccount[]
  /** What the accounts are called in the app, to leave that out of what the AI is sent. */
  names: readonly Pick<TestAccount, 'label' | 'loginName' | 'handles'>[]
  /** Saved pages that were opened again and still say the same, and those that had changed: these are no evidence any more. */
  reopened?: ReadonlySet<string>
  outdated?: ReadonlySet<string>
  /** What was known when the run began. Its pages are sent the same way for every item, so that they are paid for once. */
  atStart?: AuditMemory
}

const walkSteps = ({ screens }: AuditMemory): AppStep[] => stepsOfWalks(screens.walks)

async function textsOf(ctx: RunCtx, steps: readonly AppStep[]): Promise<Map<string, Passage[]>> {
  return groupByPage(await ctx.deps.repo.listPassagesOfPages(steps.flatMap((s) => s.pageId ?? [])))
}

export const helpOf = (ctx: RunCtx, appRepo: AppRepository, { runIds }: SavedScreens): Promise<HelpPages | undefined> => helpPagesOf(ctx, appRepo, [ctx.run.capturedInRunId, ...runIds])

/**
 * The memory with a visit's steps: the screens it saved, but none of an account whose settings it changed, since they may show
 * what was put back afterwards. That all settings of an account were opened is kept once. `isOwn`: for the visited item itself,
 * which is judged from those screens too.
 */
export async function withVisit(ctx: RunCtx, appRepo: AppRepository, memory: AuditMemory, itemId: string, steps: readonly AppStep[], isOwn = false): Promise<AuditMemory> {
  const changed = isOwn ? new Set<string>() : await changedAccountsOf(ctx, { appRepo }, itemId, steps, ctx.run.capturedInRunId)
  const saved = memoryStepsOf(steps.filter(isScreenSaved), changed)
  const records = [...walkSteps(memory), ...memory.visited, ...saved].filter(isFullSweep)
  const isRepeated = (step: AppStep): boolean => isFullSweep(step) && records.find((r) => r.accountId === step.accountId) !== step
  const added = saved.filter((s) => !isRepeated(s))
  return {
    ...memory,
    visited: [...memory.visited, ...added],
    typed: [...memory.typed, ...steps.filter(({ action }) => action.type === 'type' || action.type === 'select')],
    passages: new Map([...memory.passages, ...(await textsOf(ctx, added))]),
  }
}

/** The steps of each item that was visited, in the order of the visits. */
function visitsIn(steps: readonly AppStep[]): Map<string, AppStep[]> {
  const itemIds = new Set(steps.flatMap((s) => s.itemId ?? []))
  return new Map([...itemIds].map((id) => [id, steps.filter((s) => s.itemId === id)]))
}

const NO_SCREENS: SavedScreens = { walks: [], runIds: [], swept: new Set(), oldest: null, pageCount: 0 }

/** The screens, where an old record that all settings were opened doesn't count: the app may have others by now, so they are opened again. */
function withoutOldSweeps(screens: SavedScreens, now: number): SavedScreens {
  const old = new Set(screens.walks.filter((w) => now - Date.parse(w.savedAt) >= SCREENS_FRESH_MS).map((w) => w.accountId))
  return {
    ...screens,
    walks: screens.walks.map((w) => (old.has(w.accountId) ? { ...w, steps: w.steps.filter((s) => !isFullSweep(s)) } : w)),
    swept: new Set([...screens.swept].filter((key) => !old.has(key.split('|')[0] as string))),
  }
}

/**
 * What a run knows of the app, from what is stored: at its start, when a server takes an audit over, and when a run is judged
 * again. `app`: null when its test accounts were removed since, which leaves what the run itself did.
 */
export async function auditMemoryOf(ctx: RunCtx, appRepo: AppRepository, app: Pick<ProjectSetup, 'source' | 'accounts'> | null, platform: string): Promise<AuditMemory> {
  const deps = { repo: ctx.deps.repo, appRepo }
  const now = ctx.deps.now()
  const saved = app === null ? NO_SCREENS : await withOtherVisits(deps, ctx.run.projectId, app, await savedScreensOf(deps, ctx.run.projectId, app), now)
  const screens = withoutOldSweeps(saved, now)
  let memory: AuditMemory = {
    platform,
    screens,
    swept: screens.swept,
    visited: [],
    typed: [],
    passages: await textsOf(ctx, stepsOfWalks(screens.walks)),
    help: await helpOf(ctx, appRepo, screens),
    accounts: (app?.accounts ?? []).map(agentAccountOf),
    names: (app?.accounts ?? []).map(({ label, loginName, handles }) => ({ label, loginName, handles })),
  }
  for (const [itemId, steps] of visitsIn(await appRepo.listSteps(ctx.run.capturedInRunId))) memory = await withVisit(ctx, appRepo, memory, itemId, steps)
  return { ...memory, atStart: memory }
}

/** The screens the item is judged from, those that fit it best last. */
export const screensFor = (item: AssessItem, memory: AuditMemory): AppStep[] => pickSavedScreens(item, [...walkSteps(memory), ...memory.visited], memory.passages)

/** Answers the item from every saved page. The app isn't opened. */
export async function answerFromSavedScreens(ctx: RunCtx, item: AssessItem, memory: AuditMemory, meter: TokenMeter, cap: number): Promise<Judgement> {
  return answerFromMap(ctx, { item, map: await appMapOf(ctx, memory), memory, place: item.place ?? null, stoppedBy: null, meter, cap })
}

export interface AfterCheck extends Pick<MapAnswerInput, 'stoppedBy' | 'highlighter' | 'meter' | 'cap'> {
  item: AssessItem
  /** Everything that was done in the app for the item. */
  steps: readonly AppStep[]
  /** The answer that only the platform's own pages state. The item is then judged from those pages and what this run saw in the app. */
  claim?: Judgement
}

/** The pages that state the claim, and the screens that were opened since the run began: the others were read for it already. */
function pagesForClaim(map: AppMap, { proof }: Judgement, { visited }: AuditMemory): AppMap {
  const ids = new Set([...(proof ?? []).map((p) => p.pageId), ...visited.flatMap((s) => s.pageId ?? [])])
  return { ...map, pages: map.pages.filter((p) => ids.has(p.pageId)) }
}

/** Answers the item from what was done in the app for it, and from every page known before. */
export async function answerAfterCheck(ctx: RunCtx, appRepo: AppRepository, memory: AuditMemory, { item, claim, ...check }: AfterCheck): Promise<Judgement> {
  const known = await withVisit(ctx, appRepo, memory, item.id, check.steps, true)
  const map = await appMapOf(ctx, known)
  const input = { ...check, item, memory: known, place: item.place ?? null }
  if (claim === undefined) return answerFromMap(ctx, { ...input, map })
  return answerFromMap(ctx, { ...input, map: pagesForClaim(map, claim, known), memory: { ...known, atStart: undefined } })
}

/**
 * Whether the item needs no visit: a yes or no with a quote that was found, or a question that doesn't apply. What only the
 * platform's own pages state of its app still has to be seen there.
 */
export const isSettled = (judgement: Judgement): boolean => judgement.result === 'not_applicable' || (judgement.verifiedAnswer && judgement.lacksAppProof !== true)

/** An account that a visit found it can't go on with. */
export interface SetAside {
  accountId: string
  why: string
  /** For the rest of the audit (the app stopped it), until the next day (its daily time limit), or for a while (its pages can't be read). */
  for: 'audit' | 'day' | 'moment'
}

export interface VisitInput {
  /** The ids of the accounts it may use. */
  usable: ReadonlySet<string>
  /** What earlier visits changed in the app and could not put back. */
  leftChanged: AppChange[]
  /** Whether the platform's own pages answer the item already. */
  isClaimed?: boolean
  /** Cuts the visit off. By default after AUDIT_VISIT_TIMEOUT_MS. */
  timeUp?: AbortSignal
}

export interface Visit {
  /** Null when there was nothing to judge, or judging failed. */
  judgement: Judgement | null
  memory: AuditMemory
  setAside: SetAside[]
  leftChanged: AppChange[]
  /** Why the audit can't go on. */
  stop: StopReason | null
}

/** Looks for the item in the app, as accounts that are signed in already. */
async function lookInApp(ctx: RunCtx, setup: CheckSetup, item: AssessItem, memory: AuditMemory, screens: readonly AppStep[], input: VisitInput, itemTokenLimit: number): Promise<CheckOutcome> {
  const seen = screens.filter((s) => !isFullSweep(s)).slice(-APP_SEEN_SCREENS_LINES)
  const signal = AbortSignal.any([ctx.signal, input.timeUp ?? AbortSignal.timeout(AUDIT_VISIT_TIMEOUT_MS)])
  const { outcome } = await checkInApp({ ...ctx, signal }, withNobodyWaiting(setup), {
    item,
    leftChanged: input.leftChanged,
    help: null,
    seenScreens: seenScreenLines(seen, await pagesOf(ctx, seen)),
    seenAreJudged: true,
    isClaimed: input.isClaimed,
    sweptSettings: memory.swept,
    tour: false,
    mustBeSignedIn: true,
    // An earlier visit for this item may have been cut off.
    firstPosition: nextPosition(await setup.appRepo.listSteps(ctx.run.id, item.id)),
    itemTokenLimit,
  })
  return outcome
}

/** Judges the item from what the visit saw and the screens known before. */
async function judgeVisit(ctx: RunCtx, setup: CheckSetup, item: AssessItem, known: AuditMemory, { steps, stoppedBy, stop }: CheckOutcome): Promise<Pick<Visit, 'judgement' | 'stop'>> {
  if (stop === 'error' || stop === 'no_account') return { judgement: null, stop: null }
  if (stop !== null && stop !== 'timeout') return { judgement: null, stop }
  const isCutOff = stop === 'timeout' || stoppedBy !== null
  if (isCutOff && !steps.some(isScreenSaved)) return { judgement: null, stop: null }
  const { meter, runCap: cap } = setup
  const highlighter = liveHighlighter(ctx, setup.pool, steps, await pagesOf(ctx, steps), { ...setup.source, accounts: setup.agents })
  const judged = await judgeOrStop(ctx, { meter, maxTokens: cap }, async () => {
    const judgement = await answerAfterCheck(ctx, setup.appRepo, known, { item, steps, stoppedBy, highlighter, meter, cap })
    // Its close-ups are taken now, while its pages are still open.
    return judgement.hold()
  })
  return { judgement: judged.created, stop: judged.stop }
}

/** Whether it is up to a person to sign the account in again, as the account itself says by now, or somebody has done so since. */
async function isPersonsMatter(ctx: RunCtx, appRepo: AppRepository, accountId: string, since: number): Promise<boolean> {
  try {
    const account = await appRepo.getTestAccount(accountId)
    return account?.connection === 'needs_reconnect' || Date.parse(account?.connectionCheckedAt ?? '') >= since
  } catch (err) {
    logRunProblem(ctx, 'Could not read whether an account needs reconnecting', err)
    return false
  }
}

/** The accounts the visit can't go on with. One that a person has to sign in isn't among them: the account says so itself. `since`: when the visit began. */
async function setAsideBy(ctx: RunCtx, setup: CheckSetup, usable: ReadonlySet<string>, { steps, stoppedBy }: CheckOutcome, since: number): Promise<SetAside[]> {
  const stopped = stoppedBy === null ? undefined : [...steps].reverse().find((s) => s.outcome === 'blocked')
  const found = await Promise.all(
    setup.agents.map(async ({ id, label }): Promise<SetAside[]> => {
      if (stoppedBy !== null && stopped?.accountId === id) return [{ accountId: id, why: `${label}: ${stoppedBy.detail}`, for: stoppedBy.detail === TIME_LIMIT_REASON ? 'day' : 'audit' }]
      const { unusable } = setup.pool.stateOf(id)
      if (!usable.has(id) || unusable === null || (await isPersonsMatter(ctx, setup.appRepo, id, since))) return []
      return [{ accountId: id, why: `${label}: ${unusable}.`, for: 'moment' }]
    }),
  )
  return found.flat()
}

/** The memory with the visit. When its screens can't be read back, the item keeps its answer and the others go without them. */
export async function rememberVisit(ctx: RunCtx, appRepo: AppRepository, memory: AuditMemory, itemId: string, steps: readonly AppStep[]): Promise<AuditMemory> {
  try {
    return await withVisit(ctx, appRepo, memory, itemId, steps)
  } catch (err) {
    await endIfRunGone(ctx)
    logRunProblem(ctx, 'Could not read the screens of a visit back, so other items are judged without them', err)
    return memory
  }
}

/**
 * Looks in the app for an item that the saved screens leave open, and judges it from both. Whatever the visit changed is put
 * back, and what can't be is handed on.
 */
export async function visitForMissingEvidence(ctx: RunCtx, setup: CheckSetup, item: AssessItem, memory: AuditMemory, input: VisitInput): Promise<Visit> {
  const { appRepo, pool, meter } = setup
  const since = ctx.deps.now()
  const itemTokenLimit = visitTokenLimit({ used: meter.used(), cap: setup.runCap })
  if (itemTokenLimit <= meter.used()) return { judgement: null, memory, setAside: [], leftChanged: input.leftChanged, stop: 'tokens' }
  for (const { id } of setup.agents.filter((a) => !input.usable.has(a.id))) pool.markUnusable(id, NOT_IN_USE)

  const screens = screensFor(item, memory)
  let visit: Omit<Visit, 'leftChanged'>
  let stillChanged: AppChange[] = []
  try {
    const outcome = await lookInApp(ctx, setup, item, memory, screens, input, itemTokenLimit)
    const hasSearchedHelp = outcome.steps.some((s) => s.action.type === 'search_help' && s.outcome === 'done')
    const help = hasSearchedHelp ? ((await helpOf(ctx, appRepo, memory.screens)) ?? memory.help) : memory.help
    const known: AuditMemory = { ...memory, help, swept: outcome.sweptSettings }
    const judged = await judgeVisit(ctx, setup, item, known, outcome)
    visit = { ...judged, memory: await rememberVisit(ctx, appRepo, known, item.id, outcome.steps), setAside: await setAsideBy(ctx, setup, input.usable, outcome, since) }
  } finally {
    stillChanged = await putBack(ctx, setup, item.id)
    // An app may renew a sign-in while it is used: none is lost with a server that stops.
    await restApp(ctx, setup)
  }
  return { ...visit, leftChanged: [...input.leftChanged.filter((c) => c.itemId !== item.id), ...stillChanged] }
}

/** Whether a page showed the answer, rather than that nothing did. */
const isShown = (judgement: Judgement | null): boolean => judgement !== null && judgement.result !== null && judgement.isByAbsence !== true && (judgement.proof ?? []).length > 0

/**
 * Which judgement an item keeps: its visit's when something seen backs it, else the first that has an answer. What a page showed
 * isn't given up because it wasn't found later: an app may show its pages differently on each visit.
 */
export function betterOf(first: Judgement | null, second: Judgement | null): Judgement | null {
  if (isShown(first) && second?.isByAbsence === true) return first
  if (second !== null && (isSettled(second) || second.backed)) return second
  if (first !== null && first.result !== null) return first
  return second ?? first
}

/** Whether an earlier run found the answer on a page. */
export const wasFound = (earlier: Suggestion | undefined): earlier is Suggestion =>
  earlier !== undefined && earlier.suggestedResult !== null && earlier.quotes.some((q) => q.verified)

/**
 * Stores the item's judgement, with why it wasn't looked for in the app (`addition`). An answer that an earlier run found on a
 * page stays instead when the audit found none: not finding it again doesn't make it wrong.
 */
export async function keepEarlierAnswer(ctx: RunCtx, judgement: Judgement, earlier: Suggestion | undefined, addition: string | null): Promise<Suggestion | null> {
  return judgement.result === null && wasFound(earlier) ? storeSuggestion(ctx, copyOf(ctx, earlier)) : judgement.store(addition ?? undefined)
}

/** Why no visit could show the item. Null: the app may show it. `kind`: where it shows, as far as that is sure. */
export function whyNotVisited({ evidenceSource }: Pick<AssessItem, 'evidenceSource'>, kind: ItemKind | null): string | null {
  if (evidenceSource === 'documents') return IN_DOCUMENTS
  if (kind === 'code') return IN_CODE
  return kind === 'neither' ? NOWHERE : null
}

export interface LookedFor {
  item: Pick<AssessItem, 'evidenceSource'>
  kind: ItemKind | null
  /** How many accounts were connected at any time of the audit, and how many can be used now. */
  connected: number
  usable: number
  /** Whether none can be used only because the app's pages can't be read. */
  isUnreadable: boolean
  /** Whether the app isn't opened any more because the server kept stopping while it was open. */
  isCutOff: boolean
  /** Its visits so far that gave no judgement. */
  visits: number
}

/** Why the item wasn't looked for in the app, or not to the end. Null: nothing stands in the way of a visit. */
export function whyNotAnswered({ item, kind, connected, usable, isUnreadable, isCutOff, visits }: LookedFor): string | null {
  const nowhere = whyNotVisited(item, kind)
  if (nowhere !== null) return nowhere
  if (connected === 0) return NOBODY_CONNECTED
  const isVisited = visits >= AUDIT_MAX_VISITS
  if (isCutOff) return isVisited ? CUT_OFF_TWICE : SERVER_STOPPED
  if (usable === 0) return isUnreadable ? UNREADABLE : ALL_STOPPED
  return isVisited ? CUT_OFF_TWICE : null
}
