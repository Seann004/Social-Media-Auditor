/**
 * The single moves of an audit of a whole checklist: reading an item, looking for it in the app, storing what is known, waiting.
 * Each gives the progress it leads to, already kept on the run.
 */
import { betterOf, answerFromSavedScreens, isSettled, keepEarlierAnswer, visitForMissingEvidence, whyNotAnswered, whyNotVisited, type AuditMemory, type SetAside, type Visit } from './appAuditItem.js'
import { isAppLeft, usableNow, withReconnected, type AuditMove, type AuditState, type NextMoveInput } from './appAuditPlan.js'
import { answerTwins, fillIn, fromStore, saveState, storeAnswer } from './appAuditStore.js'
import { visitTokenLimit } from './appBudget.js'
import type { Judgement } from './appJudge.js'
import type { AppRepository } from './appRepository.js'
import { setupOf, type CheckSetup } from './appRunSetup.js'
import { accountSigningIn } from './appSignInLive.js'
import type { AppChange, TestAccount } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { APP_JUDGE_TOKENS, AUDIT_DAY_MS, AUDIT_MAX_VISITS, AUDIT_MOMENT_MS } from './config.js'
import type { DuplicatePlan } from './duplicateItems.js'
import { classifyItemKinds, confidentKinds } from './itemKinds.js'
import { judgeOrStop, type ItemResult } from './itemRun.js'
import type { RunPatch } from './repository.js'
import type { TokenMeter } from './runnerAssess.js'
import type { StopReason } from './runnerFinish.js'
import { endIfRunGone, logRunProblem, RunFailure, RunGoneError, type RunCtx } from './runnerShared.js'
import type { SuggestedResult, Suggestion } from './types.js'

const notOpened = (label: string): string => `${label}: The app couldn't be opened on this server.`

/** What one turn works with. */
export interface Turn {
  ctx: RunCtx
  appRepo: AppRepository
  platform: string
  /** How many items the audit was asked for. */
  total: number
  /** Those it answers, in the order of the checklist. One that is the same requirement as another gets a copy of its answer. */
  items: AssessItem[]
  plan: DuplicatePlan
  /** The suggestions of the last finished run, by item. */
  earlier: ReadonlyMap<string, Suggestion>
  meter: TokenMeter
  cap: number
  app: AppHolder
}

/** How far the audit has come. Replaced after each move, never changed in place. */
export interface Progress {
  state: AuditState
  /** The results of this audit's answers, by item. */
  results: ReadonlyMap<string, SuggestedResult | null>
  memory: AuditMemory
  /** What this turn found out about items that are still open, by item. */
  judged: ReadonlyMap<string, Judgement>
  /** Where the open items show, as far as the AI is sure. Null until it was asked. */
  kinds: ReturnType<typeof confidentKinds> | null
  /** The connected accounts that nobody is signing in, as they were last read. */
  accounts: readonly TestAccount[]
  isSigningIn: boolean
  /** What visits changed in the app and couldn't put back. */
  leftChanged: AppChange[]
}

/** Where a move leads: `stop` says why the audit can't go on. `timeout` is no such reason, since the next turn goes on. */
export type Step = { progress: Progress; stop: StopReason | null } | 'later'

const goOn = (progress: Progress): Step => ({ progress, stop: null })
const withId = (ids: readonly string[], ...more: string[]): string[] => [...new Set([...ids, ...more])]
const withoutId = (ids: readonly string[], id: string): string[] => ids.filter((other) => other !== id)
export const isoIn = (ctx: RunCtx, ms: number): string => new Date(ctx.deps.now() + ms).toISOString()

export interface AppHolder {
  /** The app for these accounts, as they are signed in now. */
  openFor(accounts: readonly TestAccount[]): Promise<CheckSetup>
  close(): Promise<void>
}

/** Keeps the progress on the run, and gives it back. */
export async function save({ ctx, meter }: Turn, progress: Progress, patch: RunPatch = {}): Promise<Progress> {
  const answered = [...progress.results.values()].filter((result) => result !== null).length
  const state = { ...progress.state, answered }
  await saveState(ctx, state, { tokensUsed: meter.used(), categoriesDone: progress.results.size, ...patch })
  return { ...progress, state }
}

/** The project's connected accounts at this moment, and the audit's state with what that changes. */
export async function accountsNow({ ctx, appRepo }: Pick<Turn, 'ctx' | 'appRepo'>, kept: AuditState): Promise<Pick<Progress, 'state' | 'accounts' | 'isSigningIn'>> {
  const app = await fromStore(ctx, () => setupOf(ctx, appRepo))
  const all = app?.accounts ?? []
  const connected = all.filter((a) => a.connection === 'connected')
  const signingIn = app === null ? null : accountSigningIn(app.source.projectId)
  const state = withReconnected(kept, all)
  return {
    state: { ...state, connected: withId(state.connected, ...connected.map((a) => a.id)) },
    accounts: connected.filter((a) => a.id !== signingIn),
    isSigningIn: signingIn !== null,
  }
}

export function usableOf({ ctx }: Pick<Turn, 'ctx'>, { accounts, state }: Pick<Progress, 'accounts' | 'state'>): TestAccount[] {
  const usable = usableNow({ accounts: accounts.map((a) => a.id), state, now: ctx.deps.now() })
  return accounts.filter((a) => usable.includes(a.id))
}

/** The audit is through with the item, which it couldn't check. */
const withUnchecked = (progress: Progress, itemId: string): Progress => {
  const { waiting, unchecked } = progress.state
  return { ...progress, state: { ...progress.state, waiting: withoutId(waiting, itemId), unchecked: withId(unchecked, itemId) } }
}

/** The item stays open, with what is known of it so far. */
function withOpen(progress: Progress, itemId: string, judgement: Judgement): Progress {
  const { waiting, unsure } = progress.state
  const state = { ...progress.state, waiting: withId(waiting, itemId), unsure: judgement.result === null ? unsure : withId(unsure, itemId) }
  return { ...progress, state, judged: new Map([...progress.judged, [itemId, judgement]]) }
}

/** Judges the item from the saved screens, unless that could cost more than the audit may. */
async function judgeSaved({ ctx, meter, cap }: Turn, { memory }: Progress, item: AssessItem): Promise<ItemResult<Judgement>> {
  if (meter.used() + APP_JUDGE_TOKENS > cap) return { created: null, stop: 'tokens' }
  return judgeOrStop(ctx, { meter, maxTokens: cap }, () => answerFromSavedScreens(ctx, item, memory, meter, cap))
}

/** Stores the item's answer, gives those that are the same requirement a copy, and counts them. One that can't be stored isn't checked. */
async function store(turn: Turn, progress: Progress, item: AssessItem, judgement: Judgement, addition: string | null = null): Promise<Step> {
  const { ctx, plan, earlier } = turn
  let answer: Suggestion | null = null
  try {
    answer = await storeAnswer(ctx, item.id, () => keepEarlierAnswer(ctx, judgement, earlier.get(item.id), addition))
  } catch (err) {
    if (err instanceof RunGoneError) throw err
    await endIfRunGone(ctx)
    logRunProblem(ctx, `Could not store the answer to item ${item.id}`, err)
  }
  if (answer === null) return goOn(await save(turn, withUnchecked(progress, item.id)))

  const stored = [answer, ...(await answerTwins(ctx, plan, answer, earlier, (id) => progress.results.has(id)))]
  const { state } = progress
  // What is proven is kept before it is filled in: a turn that is cut off in between is finished by the next one.
  const kept = await save(turn, {
    ...progress,
    results: new Map([...progress.results, ...stored.map((s) => [s.itemId, s.suggestedResult] as const)]),
    state: {
      ...state,
      waiting: withoutId(state.waiting, item.id),
      unsure: withoutId(state.unsure, item.id),
      proven: judgement.proven ? withId(state.proven, ...stored.map((s) => s.itemId)) : state.proven,
    },
  })
  const filled = await fillIn(ctx, kept.state.proven, stored)
  return goOn(filled === 0 ? kept : await save(turn, { ...kept, state: { ...kept.state, filled: kept.state.filled + filled } }))
}

/** Judges an item from the saved screens for the first time. What these don't settle waits until every item was read. */
async function read(turn: Turn, progress: Progress, item: AssessItem): Promise<Step> {
  const { created: judgement, stop } = await judgeSaved(turn, progress, item)
  if (stop !== null) return { progress, stop }
  if (judgement === null) return goOn(await save(turn, withUnchecked(progress, item.id)))
  return isSettled(judgement) ? store(turn, progress, item, judgement) : goOn(await save(turn, withOpen(progress, item.id, judgement)))
}

/** Asks the AI where the open items show. One that the checklist calls a matter of documents needs no such answer. */
export async function withKinds({ ctx, items, meter, cap }: Turn, progress: Progress): Promise<Progress> {
  const isOpen = (id: string): boolean => !progress.results.has(id) && !progress.state.unchecked.includes(id)
  const open = items.filter((i) => isOpen(i.id) && i.evidenceSource !== 'documents')
  if (open.length === 0) return { ...progress, kinds: {} }
  const sortItems = ctx.deps.app?.sortItems ?? classifyItemKinds
  const asked = open.map(({ id, text, name, category, helpText }) => ({ id, text, name, category, helpText }))
  const { apiKey, model } = ctx.deps
  const { answers, tokens } = await sortItems(asked, { apiKey, model, signal: ctx.signal, maxTokens: cap - meter.used() })
  meter.add(tokens)
  return { ...progress, kinds: confidentKinds(answers) }
}

const kindOf = ({ kinds }: Progress, itemId: string) => kinds?.[itemId]?.kind ?? null

/** Stores an item that isn't looked for in the app, or not any more, with the reason. */
async function storeOpen(turn: Turn, progress: Progress, item: AssessItem): Promise<Step> {
  const { created: judgement, stop } = await firstJudgement(turn, progress, item)
  if (stop !== null) return { progress, stop }
  if (judgement === null) return goOn(await save(turn, withUnchecked(progress, item.id)))
  if (isSettled(judgement)) return store(turn, progress, item, judgement)
  const { state, accounts } = progress
  const kind = kindOf(progress, item.id)
  const addition = whyNotAnswered({
    item,
    kind,
    connected: state.connected.length,
    usable: usableOf(turn, progress).length,
    isUnreadable: accounts.length > 0 && accounts.every((a) => state.setAside[a.id]?.for === 'moment'),
    isCutOff: isAppLeft(state),
    visits: state.visits[item.id] ?? 0,
  })
  // The app may show it, only nobody could look: it is among those that another audit may check.
  if (whyNotVisited(item, kind) !== null) return store(turn, progress, item, judgement, addition)
  // Kept before its answer is stored, or a server that stops in between would leave an item that looks checked. It waits until then.
  const marked = await save(turn, { ...progress, state: { ...state, unchecked: withId(state.unchecked, item.id) } })
  return store(turn, marked, item, judgement, addition)
}

/** What the saved screens said about the item. Asked again when a restart has lost it. */
async function firstJudgement(turn: Turn, progress: Progress, item: AssessItem): Promise<ItemResult<Judgement>> {
  const known = progress.judged.get(item.id)
  return known === undefined ? judgeSaved(turn, progress, item) : { created: known, stop: null }
}

const ASIDE_MS = { audit: null, day: AUDIT_DAY_MS, moment: AUDIT_MOMENT_MS } as const

function withSetAside(ctx: RunCtx, { setAside, ...state }: AuditState, found: readonly SetAside[]): AuditState {
  const marks = found.map(({ accountId, ...aside }) => {
    const wait = ASIDE_MS[aside.for]
    return [accountId, { ...aside, at: isoIn(ctx, 0), until: wait === null ? null : isoIn(ctx, wait) }] as const
  })
  return { ...state, setAside: { ...setAside, ...Object.fromEntries(marks) } }
}

/** The app, opened for these accounts. Null when it couldn't be opened on this server. */
async function openApp({ ctx, app }: Turn, usable: readonly TestAccount[]): Promise<CheckSetup | null> {
  try {
    return await app.openFor(usable)
  } catch (err) {
    if (err instanceof RunGoneError || err instanceof RunFailure) throw err
    await endIfRunGone(ctx)
    logRunProblem(ctx, 'Could not open the app', err)
    return null
  }
}

/** Looks for the item in the app. Null when the visit broke off; whatever it had changed is still known then. */
async function lookFor(turn: Turn, setup: CheckSetup, progress: Progress, item: AssessItem, usable: readonly TestAccount[]): Promise<Visit | null> {
  const { ctx } = turn
  try {
    return await visitForMissingEvidence(ctx, setup, item, progress.memory, { usable: new Set(usable.map((a) => a.id)), leftChanged: progress.leftChanged })
  } catch (err) {
    if (err instanceof RunGoneError) throw err
    await endIfRunGone(ctx)
    logRunProblem(ctx, `Looking for item ${item.id} in the app broke off`, err)
    return null
  }
}

/** Looks for an open item in the app, and stores it as it is known then, unless another account could still look. */
async function visit(turn: Turn, progress: Progress, item: AssessItem): Promise<Step> {
  const { ctx, appRepo, meter, cap } = turn
  if (visitTokenLimit({ used: meter.used(), cap }) <= meter.used()) return { progress, stop: 'tokens' }
  const usable = usableOf(turn, progress)
  const setup = await openApp(turn, usable)
  if (setup === null) {
    const forNow = usable.map(({ id, label }): SetAside => ({ accountId: id, why: notOpened(label), for: 'moment' }))
    return goOn(await save(turn, { ...progress, state: withSetAside(ctx, progress.state, forNow) }))
  }

  // Counted before it begins: a visit that takes the server down never comes back to say so.
  const { visits, cutOff } = progress.state
  const count = (visits[item.id] ?? 0) + 1
  const begun = await save(turn, { ...progress, state: { ...progress.state, visits: { ...visits, [item.id]: count }, cutOff: cutOff + 1 } }, { currentItemId: item.id })
  const visited = await lookFor(turn, setup, begun, item, usable)
  if (visited === null) {
    const leftChanged = await fromStore(ctx, () => appRepo.listChanges(ctx.run.id, { unrestoredOnly: true }))
    return goOn(await save(turn, { ...begun, state: { ...begun.state, cutOff: 0 }, leftChanged }))
  }
  const { judgement: found, memory, leftChanged, setAside, stop } = visited
  const after = await save(turn, { ...begun, memory, leftChanged, state: withSetAside(ctx, { ...begun.state, cutOff: 0 }, setAside) })
  if (found === null || stop !== null) return { progress: after, stop }
  if (isSettled(found) || found.backed) return store(turn, after, item, found)

  const isFirstNeeded = after.state.unsure.includes(item.id)
  const first = isFirstNeeded ? await firstJudgement(turn, after, item) : { created: null, stop: null }
  if (first.stop !== null) return { progress: after, stop: first.stop }
  const better = betterOf(first.created, found) ?? found
  const mayGoOn = setAside.length > 0 && count < AUDIT_MAX_VISITS
  return mayGoOn ? goOn(await save(turn, withOpen(after, item.id, better))) : store(turn, after, item, better)
}

/** Lets the run wait outside the queue, where this server's keeper finds it when its time has come. */
async function wait(turn: Turn, progress: Progress, { until, for: who }: Extract<AuditMove, { kind: 'wait' }>): Promise<Step> {
  const nextDays = progress.state.nextDays + (who === 'account' ? 1 : 0)
  await save(turn, { ...progress, state: { ...progress.state, nextDays } }, { status: 'queued', resumeAfter: until, currentItemId: null })
  return 'later'
}

export async function make(turn: Turn, progress: Progress, move: Exclude<AuditMove, { kind: 'end' }>): Promise<Step> {
  if (move.kind === 'wait') return wait(turn, progress, move)
  const item = turn.items.find((i) => i.id === move.itemId) as AssessItem
  if (move.kind === 'read') return read(turn, progress, item)
  return move.kind === 'visit' ? visit(turn, progress, item) : storeOpen(turn, progress, item)
}

export function planOf({ ctx, items }: Turn, progress: Progress): NextMoveInput {
  const { state, results, accounts, isSigningIn } = progress
  return {
    itemIds: items.map((i) => i.id),
    stored: new Set(results.keys()),
    state,
    notVisited: new Set(items.filter((i) => whyNotVisited(i, kindOf(progress, i.id)) !== null).map((i) => i.id)),
    accounts: accounts.map((a) => a.id),
    isSigningIn,
    now: ctx.deps.now(),
  }
}
