/**
 * The items of an app run, in three passes, so that a server that stops partway loses little:
 * 1. every item is answered from the saved pages, with nothing opened, and each answer is stored at once;
 * 2. the pages these answers rest on are opened again, and an answer whose page has changed is replaced;
 * 3. only the items still open are looked for in the app, and what each look finds is stored before the next. Those that the
 *    platform's own pages answer come last: they keep that answer, marked, when the run can't look for them any more.
 */
import { answerAfterCheck, betterOf, helpOf, isSettled, rememberVisit, screensFor, type AuditMemory } from './appAuditItem.js'
import { itemTokenLimit, looksWithin } from './appBudget.js'
import { nextPosition } from './appCollect.js'
import { freshHelpKeys } from './appHelpPages.js'
import { liveHighlighter, type Judgement } from './appJudge.js'
import { appMapOf } from './appMap.js'
import { checkInApp, leftByEarlierRuns, pagesOf, putBack, putBackLeftOver, restApp, seenScreenLines, type CheckSetup, type HelpState } from './appRunSetup.js'
import { TIME_LIMIT_REASON } from './appSafetyBlock.js'
import { isFullSweep } from './appSteps.js'
import type { AppChange, AppStep, StoppedBy } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { APP_JUDGE_TOKENS, APP_MAX_HELP_PAGES, APP_SEEN_SCREENS_LINES } from './config.js'
import { judgeOrStop, type Progress } from './itemRun.js'
import { answerFromMap } from './mapAnswer.js'
import { judgeReserveOf } from './mapCost.js'
import { pictureScreens, pictureTheRest, type QuotePictures } from './quotePictures.js'
import { answerWithLiveProof, confirmWithLiveProof, unopenedNote, withoutUnopened } from './proofCheck.js'
import type { StopReason } from './runnerFinish.js'
import { highlightKey } from './runnerHighlights.js'
import { endIfRunGone, isGroqLimit, logRunProblem, RunGoneError, updateRun, type RunCtx } from './runnerShared.js'
import type { Suggestion } from './types.js'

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

/** One item and what the run has for it so far. */
interface Entry {
  item: AssessItem
  /** The best judgement so far. Null: none could be made. */
  kept: Kept | null
  /** What is stored for the item now. A judgement of the saved pages that found nothing isn't: the item stays unfinished until it is looked for. */
  stored: Suggestion | null
  /** How many pages were known when it was last judged. */
  seen: number
  /** What was done in the app for it. Null: it wasn't looked for. */
  look: { steps: AppStep[]; stoppedBy: StoppedBy | null } | null
}

const isDone = ({ kept }: Entry): boolean => kept !== null && isSettled(kept.judgement)
/** For an item that the run ended or ran short before the app was opened for it. */
const NOT_LOOKED_FOR = 'This check did not get to look for it in the app.'

const withNotLooked = ({ judgement, addition }: Kept): Kept => ({ judgement, addition: addition === null ? NOT_LOOKED_FOR : `${addition} ${NOT_LOOKED_FOR}` })

const isClaimed = ({ kept }: Entry): boolean => kept?.judgement.lacksAppProof === true
const mayImprove = (j: Judgement): boolean => j.result === null || j.result === 'partially'
const knownPages = ({ visited, help }: AuditMemory): number => visited.length + (help?.sources ?? []).reduce((n, s) => n + s.pageIds.size, 0)

/** The better of two judgements; the first when the second adds nothing. */
const betterKept = (first: Kept | null, found: Kept): Kept => (first !== null && betterOf(first.judgement, found.judgement) === first.judgement ? first : found)

async function storeQuietly(ctx: RunCtx, store: () => Promise<Suggestion | null>): Promise<Suggestion | null> {
  try {
    return await store()
  } catch (err) {
    if (err instanceof RunGoneError) throw err
    logRunProblem(ctx, 'Could not store a judgement', err)
    return null
  }
}

/** Stores this judgement as the item's one suggestion of the run, in place of the one it has. That one stays when it can't be. */
async function withStored(ctx: RunCtx, entry: Entry, kept: Kept): Promise<Entry> {
  const { stored: old } = entry
  if (old !== null) {
    // A run that was ended elsewhere keeps what it has: nothing is taken away that could no longer be put back.
    await endIfRunGone(ctx)
    try {
      await ctx.deps.repo.removeSuggestion(old.id)
    } catch (err) {
      await endIfRunGone(ctx)
      logRunProblem(ctx, 'Could not replace a stored judgement, so it stays', err)
      return { ...entry, kept }
    }
  }
  const stored = await storeQuietly(ctx, () => kept.judgement.store(kept.addition ?? undefined))
  if (stored !== null || old === null) return { ...entry, kept, stored }
  const { id: _id, ...earlier } = old
  return { ...entry, kept, stored: await storeQuietly(ctx, () => ctx.deps.repo.addSuggestion(earlier)) }
}

/** Takes back what is stored for an item that is open again. */
async function withoutStored(ctx: RunCtx, entry: Entry): Promise<Entry> {
  if (entry.stored === null) return entry
  try {
    await ctx.deps.repo.removeSuggestion(entry.stored.id)
    return { ...entry, stored: null }
  } catch (err) {
    await endIfRunGone(ctx)
    logRunProblem(ctx, 'Could not take back an answer whose page has changed', err)
    return entry
  }
}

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

/** The help pages that needn't be read again. When that can't be told, they are. */
async function savedHelp(ctx: RunCtx, { help }: AuditMemory): Promise<ReadonlySet<string>> {
  try {
    return await freshHelpKeys(ctx.deps.repo, help, ctx.deps.now())
  } catch (err) {
    await endIfRunGone(ctx)
    logRunProblem(ctx, 'Could not tell which help pages are saved already', err)
    return new Set()
  }
}

/** The first pass. The entries are the items it came to. */
async function answerFromSaved(ctx: RunCtx, { meter, runCap: cap }: CheckSetup, items: readonly AssessItem[], memory: AuditMemory): Promise<{ entries: Entry[]; stop: StopReason | null }> {
  let entries: Entry[] = []
  for (const item of items) {
    await updateRun(ctx, { currentItemId: item.id, currentStep: 0 })
    const read = await judgeOrStop(ctx, { meter, maxTokens: cap }, async (): Promise<Kept> => {
      const map = await appMapOf(ctx, memory)
      const judgement = await answerFromMap(ctx, { item, map, memory, place: item.place ?? null, stoppedBy: null, meter, cap })
      return { judgement, addition: unopenedNote(ctx, judgement, map, memory) }
    })
    if (read.stop !== null) return { entries, stop: read.stop }
    const kept = read.created
    const entry: Entry = { item, kept, stored: null, seen: knownPages(memory), look: null }
    entries = [...entries, kept !== null && kept.judgement.result !== null ? await withStored(ctx, entry, kept) : entry]
    await updateRun(ctx, { tokensUsed: meter.used() })
  }
  return { entries, stop: null }
}

const restsOnOutdated = ({ proof }: Judgement, { outdated }: AuditMemory): boolean => (proof ?? []).some(({ pageId }) => outdated?.has(pageId) === true)

/** The second pass, for one answer: it stays, says that its page wasn't opened again, or is replaced by what the page says now. */
async function confirmOne(ctx: RunCtx, setup: CheckSetup, entry: Entry, memory: AuditMemory): Promise<{ entry: Entry; memory: AuditMemory }> {
  const { item, kept } = entry
  if (kept === null || kept.judgement.result === null) return { entry, memory }
  const { meter, runCap: cap } = setup
  // The answer is paid for, so this is done also when it used up the budget.
  const input = { item, memory, place: item.place ?? null, stoppedBy: null, meter, cap }
  const { created: live } = await judgeOrStop(ctx, { meter, maxTokens: Infinity }, () =>
    // An earlier item's answer rested on the same page, and that page has changed.
    restsOnOutdated(kept.judgement, memory) ? answerWithLiveProof(ctx, setup, input) : confirmWithLiveProof(ctx, setup, input, kept.judgement),
  )
  if (live === null) return { entry, memory }
  const now: Kept = { judgement: live.judgement, addition: live.addition }
  if (now.judgement === kept.judgement && now.addition === kept.addition) return { entry, memory: live.memory }
  const seen = knownPages(live.memory)
  if (now.judgement.result === null) return { entry: await withoutStored(ctx, { ...entry, kept: now, seen }), memory: live.memory }
  return { entry: await withStored(ctx, { ...entry, seen }, now), memory: live.memory }
}

interface Looked {
  entry: Entry
  carried: Carried
  stop: StopReason | null
}

/** The third pass, for one item. What was opened since it was last judged may answer it already. */
async function checkOne(ctx: RunCtx, setup: CheckSetup, entry: Entry, carried: Carried, itemsLeft: number): Promise<Looked> {
  const { item } = entry
  const { meter, runCap: cap } = setup
  let now = entry
  let known = carried
  // What only the platform states has to be seen in the app: the pages opened for other items are judged with its own screens.
  if (!isClaimed(entry) && knownPages(carried.memory) > entry.seen) {
    const read = await judgeOrStop(ctx, { meter, maxTokens: cap }, () => answerWithLiveProof(ctx, setup, { item, memory: carried.memory, place: item.place ?? null, stoppedBy: null, meter, cap }))
    if (read.stop !== null) return { entry, carried, stop: read.stop }
    if (read.created !== null) {
      const { judgement, addition, memory } = read.created
      known = { ...known, memory }
      now = { ...now, seen: knownPages(memory) }
      const better = betterKept(now.kept, { judgement, addition })
      if (better !== now.kept) now = better.judgement.result === null ? { ...now, kept: better } : await withStored(ctx, now, better)
      if (isDone(now)) return { entry: now, carried: known, stop: null }
    }
  }
  const used = meter.used()
  const share = { used, runCap: cap, ...(isClaimed(now) ? {} : { judgeReserve: await reserveFor(ctx, known.memory) }) }
  // Each look gets enough to come somewhere, even if that leaves none for the last items.
  const looks = looksWithin({ ...share, itemsLeft })
  if (looks > 0) return lookInApp(ctx, setup, now, { ...known, isToured: true }, { limit: itemTokenLimit({ ...share, itemsLeft: looks }), tour: !carried.isToured })
  // An answer that only the platform states gets the sentence at the end of the run (withNotLookedFor).
  if (now.kept === null || isClaimed(now)) return { entry: now, carried: known, stop: null }
  return { entry: await withStored(ctx, now, withNotLooked(now.kept)), carried: known, stop: null }
}

/** Looks for the item in the app and judges it from what that showed and every page known before. */
async function lookInApp(ctx: RunCtx, setup: CheckSetup, entry: Entry, known: Carried, { limit, tour }: { limit: number; tour: boolean }): Promise<Looked> {
  const { item } = entry
  const { memory } = known
  const { appRepo, meter, runCap: cap } = setup
  const seen = screensFor(item, memory).filter((s) => !isFullSweep(s)).slice(-APP_SEEN_SCREENS_LINES)
  const { outcome, steps, help } = await checkInApp(ctx, setup, {
    item,
    leftChanged: known.leftChanged,
    // Help pages can't show what the app does.
    help: isClaimed(entry) ? null : known.help,
    seenScreens: seenScreenLines(seen, await pagesOf(ctx, seen)),
    seenAreJudged: true,
    isClaimed: isClaimed(entry),
    sweptSettings: memory.swept,
    tour,
    // Its proof page may have been opened again before.
    firstPosition: nextPosition(await appRepo.listSteps(ctx.run.id, item.id)),
    itemTokenLimit: limit,
  })
  const now: AuditMemory = { ...memory, swept: outcome.sweptSettings, help: (await helpOf(ctx, appRepo, memory.screens)) ?? memory.help }
  const carried: Carried = { ...known, help: help ?? known.help, memory: await rememberVisit(ctx, appRepo, now, item.id, steps) }
  const { stoppedBy } = outcome
  // No judgement from here on keeps what the saved pages partly showed. An item they left open stays unfinished, with its earlier answer.
  const looked: Entry = { ...entry, look: { steps, stoppedBy }, seen: knownPages(carried.memory) }
  if (outcome.stop !== null) return { entry: looked, carried, stop: outcome.stop === 'error' ? null : outcome.stop }

  const judged = await judgeOrStop(ctx, { meter, maxTokens: cap }, async (): Promise<Kept> => {
    const highlighter = liveHighlighter(ctx, setup.pool, steps, await pagesOf(ctx, steps), { ...setup.source, accounts: setup.agents })
    const found = await answerAfterCheck(ctx, appRepo, now, { item, steps, stoppedBy, highlighter, meter, cap, ...(isClaimed(entry) && entry.kept !== null ? { claim: entry.kept.judgement } : {}) })
    const better = betterKept(entry.kept, { judgement: found, addition: null })
    // It may be stored again at the end of the run: its close-ups are taken now, while its pages are still open.
    return mayImprove(better.judgement) ? { ...better, judgement: await better.judgement.hold() } : better
  })
  const after = judged.created === null ? looked : await withStored(ctx, looked, judged.created)
  // The app's daily time limit: nothing more can be seen on that account today, so the run stops after this item.
  const isTimeLimit = stoppedBy?.detail === TIME_LIMIT_REASON && judged.stop === null
  return { entry: after, carried, stop: isTimeLimit ? 'app_time_limit' : judged.stop }
}

/**
 * Judges the items that were looked for and stay open once more, with everything the whole run saw. A second judgement replaces
 * the first only when it is a "yes" or "no" with a verified quote.
 */
async function judgeOpenAgain(ctx: RunCtx, setup: CheckSetup, entries: readonly Entry[], memory: AuditMemory): Promise<Entry[]> {
  let isOver = false
  const after: Entry[] = []
  for (const entry of entries) {
    const { kept, look, stored } = entry
    // Without a stored judgement its look failed, so it stays unfinished. And the same pages would only give the same answer.
    const isOpen = look !== null && stored !== null && kept !== null && mayImprove(kept.judgement) && knownPages(memory) > entry.seen
    isOver = isOver || ctx.signal.aborted || setup.meter.used() >= setup.runCap
    const second = isOpen && !isOver ? await judgeAgain(ctx, setup, entry.item, look, memory) : null
    if (second === 'limit') isOver = true
    after.push(second !== null && second !== 'limit' && second.verifiedAnswer && betterOf(kept?.judgement ?? null, second) === second ? await withStored(ctx, entry, { judgement: second, addition: null }) : entry)
  }
  return after
}

/** The second judgement; null when it failed, 'limit' when the AI limit was reached (no more calls are worth making). */
async function judgeAgain(ctx: RunCtx, { appRepo, meter, runCap }: CheckSetup, item: AssessItem, look: NonNullable<Entry['look']>, memory: AuditMemory): Promise<Judgement | null | 'limit'> {
  try {
    return await answerAfterCheck(ctx, appRepo, memory, { item, ...look, meter, cap: runCap })
  } catch (err) {
    if (err instanceof RunGoneError) throw err
    if (isGroqLimit(err)) return 'limit'
    await endIfRunGone(ctx)
    logRunProblem(ctx, `Could not judge item ${item.id} again; its first judgement is kept`, err)
    return null
  }
}

/** Says so in each answer that only the platform states and that the app was never opened for. */
async function withNotLookedFor(ctx: RunCtx, entries: readonly Entry[]): Promise<Entry[]> {
  const after: Entry[] = []
  for (const entry of entries) {
    const { kept, look, stored } = entry
    const isMissed = isClaimed(entry) && look === null && stored !== null && kept !== null
    after.push(isMissed ? await withStored(ctx, entry, withNotLooked(kept)) : entry)
  }
  return after
}

/** An answer whose words were all photographed on their pages in this run doesn't say that a page was not opened again. */
async function withPagesSeen(ctx: RunCtx, entries: readonly Entry[], pictures: QuotePictures): Promise<Entry[]> {
  const after: Entry[] = []
  for (const entry of entries) {
    const { kept, stored } = entry
    const quotes = (stored?.quotes ?? []).filter((q) => q.verified)
    const isSeen = quotes.length > 0 && quotes.every((q) => pictures.has(highlightKey(q.pageId ?? '', q.quoteText)))
    const addition = kept?.addition != null && isSeen ? withoutUnopened(kept.addition) : (kept?.addition ?? null)
    after.push(kept !== null && addition !== kept.addition ? await withStored(ctx, entry, { ...kept, addition }) : entry)
  }
  return after
}

export async function checkItems(ctx: RunCtx, setup: CheckSetup, items: AssessItem[], memory: AuditMemory): Promise<Progress> {
  const { meter } = setup
  await putBackLeftOver(ctx, await leftByEarlierRuns(ctx, setup.appRepo, setup.agents), setup.agents, async () => setup)
  const read = await answerFromSaved(ctx, setup, items, memory)
  let { stop } = read
  let carried: Carried = { memory, help: { read: new Set(), saved: await savedHelp(ctx, memory), pagesLeft: APP_MAX_HELP_PAGES }, leftChanged: [], isToured: false }
  let entries: Entry[] = []
  let pictures: QuotePictures = new Map()
  for (const first of read.entries) {
    const confirmed = await confirmOne(ctx, setup, first, carried.memory)
    entries = [...entries, confirmed.entry]
    carried = { ...carried, memory: confirmed.memory }
    pictures = await pictureScreens(ctx, setup, confirmed.entry.stored, confirmed.memory, pictures)
    await updateRun(ctx, { categoriesDone: entries.filter(isDone).length, tokensUsed: meter.used() })
  }
  await restApp(ctx, setup)

  const unsettled = entries.filter((e) => !isDone(e))
  const open = [...unsettled.filter((e) => !isClaimed(e)), ...unsettled.filter(isClaimed)]
  let done = entries.length - open.length
  for (const [at, entry] of open.entries()) {
    if (stop !== null) break
    await updateRun(ctx, { currentItemId: entry.item.id, currentStep: 0 })
    try {
      const looked = await checkOne(ctx, setup, entry, carried, open.length - at)
      carried = looked.carried
      stop = looked.stop
      entries = entries.map((e) => (e.item.id === entry.item.id ? looked.entry : e))
      if (stop === null) pictures = await pictureScreens(ctx, setup, looked.entry.stored, carried.memory, pictures)
    } finally {
      carried = { ...carried, leftChanged: [...carried.leftChanged, ...(await putBack(ctx, setup, entry.item.id))] }
    }
    // An app may renew a sign-in while it is used: kept after each item, none is lost with a server that stops.
    // The next item starts at the app's address anyway.
    await restApp(ctx, setup)
    done += 1
    await updateRun(ctx, { categoriesDone: done, tokensUsed: meter.used() })
  }
  entries = await withNotLookedFor(ctx, entries)
  // After an AI limit no second call can succeed.
  if (stop !== 'limit') entries = await judgeOpenAgain(ctx, setup, entries, carried.memory)
  await updateRun(ctx, { tokensUsed: meter.used() })
  // What covered the app at first, or the version of a page it showed then, may be gone by now.
  if (stop !== 'app_time_limit') for (const { stored } of entries) pictures = await pictureScreens(ctx, setup, stored, carried.memory, pictures)
  entries = await withPagesSeen(ctx, entries, pictures)
  await pictureTheRest(ctx, setup, entries.flatMap((e) => e.stored ?? []), carried.memory, pictures)
  return { done, stop, created: entries.flatMap((e) => e.stored ?? []) }
}
