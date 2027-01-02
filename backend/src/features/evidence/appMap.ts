/**
 * Everything SafetyAudit has saved of an app, in one map: the screens of each test account, the help pages and the policy
 * pages. An item is answered from all of it, so the map is read whole and in the same order for every item as long as it fits.
 */
import type { AuditMemory } from './appAuditItem.js'
import { withoutChrome } from './appChrome.js'
import { stepsOfWalks } from './appLibrary.js'
import type { HelpPages } from './appHelpPages.js'
import { groupByPage, STEP_LINE_POSITION } from './appJudge.js'
import { rankPages } from './appRelevance.js'
import { pagesOf } from './appRunSetup.js'
import { isFullSweep, pathOf } from './appSteps.js'
import type { AppStep, TestAccount } from './appTypes.js'
import { estimateTokens, type AssessItem } from './assess.js'
import { LOOKED_ONLY } from './appLookOnly.js'
import { MAP_MAX_LATER_TOKENS } from './config.js'
import { pageAddressOrNone } from './pageAddress.js'
import { clicksFromStart, clicksToLinked } from './pageClicks.js'
import { queryOf } from './runnerAssess.js'
import { endIfRunGone, logRunProblem, type RunCtx } from './runnerShared.js'
import type { PageSummary, Passage } from './types.js'

export type MapPageKind = 'screen' | 'help' | 'policy'

export interface MapPage {
  pageId: string
  kind: MapPageKind
  title: string
  url: string
  /** The test account whose screen it is. Null for a public page. */
  account: string | null
  savedAt: string
  screenshotPath: string | null
  passages: readonly Passage[]
  /** The fewest clicks to this page from the app's start page. Undefined: no way to it is known. */
  clicks?: number
  /** The app showed the page like this on another visit, and differently on the newest. */
  otherVisit?: boolean
  /** A deletion or download screen that was read while everything the app tried to send was stopped. */
  lookedOnly?: boolean
}

/** SafetyAudit's own record that it opened every settings section of an account. */
export interface Sweep {
  account: string | null
  passage: Passage
}

export interface AppMap {
  pages: readonly MapPage[]
  sweeps: readonly Sweep[]
}

/** What an address of the platform's rules names, against its help centre. */
const POLICY_ADDRESS = /polic(?:y|ies)|terms|legal|privacy|guidelines|standards|rules|transparency/i

/** What an official page of the platform outside the app is, by its address. */
export const officialKind = (url: string): 'help' | 'policy' => (POLICY_ADDRESS.test(pathOf(url)) ? 'policy' : 'help')

/** An address of a legal document, which an app may open in its own window. "Privacy" alone isn't one: settings are called that too. */
const DOCUMENT_ADDRESS = /(?:^|\/)(?:legal|terms|policies|policy)(?:\/|$)|privacy-policy|terms-of-|community-guidelines/i

/** What a page opened in the app shows: a screen of the app, or its rules. */
export const openedKind = (url: string): 'screen' | 'policy' => (DOCUMENT_ADDRESS.test(pathOf(url)) ? 'policy' : 'screen')

const screensOf = (memory: AuditMemory): AppStep[] => [...stepsOfWalks(memory.screens.walks), ...memory.visited].filter((s) => s.pageId !== null && memory.outdated?.has(s.pageId) !== true)

const pageOf = (summary: PageSummary | undefined, pageId: string, rest: Pick<MapPage, 'kind' | 'account' | 'passages'>): MapPage => ({
  ...rest,
  pageId,
  title: summary?.title ?? '',
  url: summary?.finalUrl ?? summary?.url ?? '',
  savedAt: summary?.capturedAt ?? '',
  screenshotPath: summary?.screenshotPath ?? null,
})

/** What makes two pages the same to a reader: the account they are of, and their text. */
export const contentOf = (p: Pick<MapPage, 'account' | 'passages'>): string => [p.account ?? '', ...p.passages.map((x) => x.text)].join('\u0000')

/** One copy of each content per account: the newest, which comes last, wins, with the shortest way to it. A page without text says nothing. */
function withoutRepeats(pages: readonly MapPage[]): MapPage[] {
  const newestOf = new Map(pages.map((p) => [contentOf(p), p.pageId]))
  const placeOf = (p: MapPage): string => `${p.url}\u0000${contentOf(p)}`
  const clicksTo = new Map<string, number>()
  for (const p of pages) if (p.clicks !== undefined) clicksTo.set(placeOf(p), Math.min(p.clicks, clicksTo.get(placeOf(p)) ?? p.clicks))
  return pages
    .filter((p) => p.passages.length > 0 && newestOf.get(contentOf(p)) === p.pageId)
    .map((p) => (clicksTo.has(placeOf(p)) ? { ...p, clicks: clicksTo.get(placeOf(p)) } : p))
}

async function screenPages(ctx: RunCtx, memory: AuditMemory): Promise<MapPage[]> {
  const steps = screensOf(memory).filter((s) => !isFullSweep(s))
  const summaries = await pagesOf(ctx, steps)
  const accountOf = new Map(steps.map((s) => [s.pageId as string, s.accountLabel]))
  // A step's own line is SafetyAudit's words, and holds what the AI typed.
  const passagesOf = (pageId: string): Passage[] => (memory.passages.get(pageId) ?? []).filter((p) => p.position !== STEP_LINE_POSITION)
  const rankable = [...accountOf].map(([pageId, account]) => ({ pageId, accountKey: account ?? '', passages: passagesOf(pageId) }))
  const ofOtherVisits = new Set(memory.screens.walks.flatMap((w) => w.otherVisits.map((s) => s.pageId)))
  const lookedOnly = new Set(steps.filter((s) => s.line.includes(LOOKED_ONLY)).map((s) => s.pageId))
  return withoutChrome(rankable).map(({ pageId, passages }) => {
    const saved = pageOf(summaries.get(pageId), pageId, { kind: 'screen', account: accountOf.get(pageId) ?? null, passages })
    const page = lookedOnly.has(pageId) ? { ...saved, lookedOnly: true } : saved
    return ofOtherVisits.has(pageId) ? { ...page, otherVisit: true } : page
  })
}

/** With every address of each page: the one it was linked at may have sent on to another. */
async function publicPages(ctx: RunCtx, { help, outdated }: AuditMemory): Promise<{ page: MapPage; addresses: string[] }[]> {
  const ids = [...new Set((help?.sources ?? []).flatMap((s) => [...s.pageIds]))].filter((id) => !outdated?.has(id))
  if (ids.length === 0) return []
  const { repo } = ctx.deps
  const [summaries, passages] = await Promise.all([repo.getPageSummaries(ids), repo.listPassagesOfPages(ids)])
  const byPage = groupByPage(passages)
  const summaryOf = new Map(summaries.map((s) => [s.id, s]))
  return ids.map((id) => {
    const page = pageOf(summaryOf.get(id), id, { kind: 'help', account: null, passages: byPage.get(id) ?? [] })
    return { page: { ...page, kind: officialKind(page.url) }, addresses: [summaryOf.get(id)?.url, summaryOf.get(id)?.finalUrl].flatMap((a) => a ?? []) }
  })
}

function sweepsOf(memory: AuditMemory): Sweep[] {
  return screensOf(memory)
    .filter(isFullSweep)
    .flatMap((s) => (memory.passages.get(s.pageId as string) ?? []).filter((p) => p.position === STEP_LINE_POSITION).map((passage) => ({ account: s.accountLabel, passage })))
}

interface Clicks {
  /** To each saved screen, by page id. */
  screens: ReadonlyMap<string, number>
  /** To each address that a saved screen links to. */
  linked: ReadonlyMap<string, number>
}

/** How many clicks each page is from the start. Without them the pages still answer the item, so a failure only leaves them out. */
async function clicksOf(ctx: RunCtx, memory: AuditMemory): Promise<Clicks> {
  const steps = screensOf(memory).filter((s) => !isFullSweep(s))
  try {
    const [summaries, outlines] = await Promise.all([pagesOf(ctx, steps), ctx.deps.repo.getPageOutlines(steps.flatMap((s) => s.pageId ?? []))])
    // A walk begins by opening the app afresh. A later switch takes an account up again wherever it had been left.
    const starts = new Set(memory.screens.walks.map((w) => w.steps[0]).filter((s) => s?.action.type === 'switch_account'))
    const recorded = steps.map((step) => ({
        runId: step.runId,
        itemId: step.itemId,
        position: step.position,
        pageId: step.pageId as string,
        accountId: step.accountId,
        address: summaries.get(step.pageId as string)?.finalUrl ?? summaries.get(step.pageId as string)?.url ?? '',
        isStart: starts.has(step),
        action: step.action,
        done: step.outcome === 'done',
        outline: outlines[step.pageId as string] ?? '',
    }))
    const screensAt = clicksFromStart(recorded)
    return { screens: screensAt, linked: clicksToLinked(recorded, screensAt) }
  } catch (err) {
    await endIfRunGone(ctx)
    logRunProblem(ctx, 'Could not count the clicks to the saved pages', err)
    return { screens: new Map(), linked: new Map() }
  }
}

async function gather(ctx: RunCtx, memory: AuditMemory): Promise<AppMap> {
  const [screens, others, clicks] = await Promise.all([screenPages(ctx, memory), publicPages(ctx, memory), clicksOf(ctx, memory)])
  const counted = screens.map((page) => {
    const count = clicks.screens.get(page.pageId)
    return count === undefined ? page : { ...page, clicks: count }
  })
  const linked = others.map(({ page, addresses }) => {
    const counts = addresses.flatMap((a) => clicks.linked.get(pageAddressOrNone(a)) ?? [])
    return counts.length === 0 ? page : { ...page, clicks: Math.min(...counts) }
  })
  return { pages: withoutRepeats([...counted, ...linked]), sweeps: sweepsOf(memory) }
}

/** The map of each memory that is still in use: items that know the same are answered from the same map. */
const mapOf = new WeakMap<AuditMemory, Promise<AppMap>>()

const isAsAtStart = (memory: AuditMemory): memory is AuditMemory & { atStart: AuditMemory } =>
  memory.atStart !== undefined && (['screens', 'visited', 'passages', 'help', 'outdated'] as const).every((key) => memory[key] === memory.atStart?.[key])

export function appMapOf(ctx: RunCtx, memory: AuditMemory): Promise<AppMap> {
  if (isAsAtStart(memory)) return appMapOf(ctx, memory.atStart)
  const known = mapOf.get(memory)
  if (known !== undefined) return known
  const map = gather(ctx, memory)
  mapOf.set(memory, map)
  map.catch(() => mapOf.delete(memory))
  return map
}

/** The text without what a test account is called in the app. */
export function withoutNames(text: string, accounts: readonly (Pick<TestAccount, 'label' | 'handles'> & Partial<Pick<TestAccount, 'loginName'>>)[]): string {
  const names = accounts.flatMap((a) => [a.loginName ?? '', ...a.handles].filter((n) => n.trim() !== '').map((name) => ({ name, label: a.label })))
  return names.sort((a, b) => b.name.length - a.name.length).reduce((done, { name, label }) => done.split(name).join(label), text)
}

export interface MapReading {
  passages: Passage[]
  /** The pages that did not fit. Nothing may be concluded from their silence. */
  leftOut: MapPage[]
  /** The pages known when the run began, when they are sent as they were then, before those seen since. */
  start?: AppMap
}

const costOf = (page: Pick<MapPage, 'passages'>): number => page.passages.reduce((sum, p) => sum + estimateTokens(p.text), 0)

const costOfAll = (pages: readonly MapPage[]): number => pages.reduce((sum, p) => sum + costOf(p), 0)

/** Which of these pages the start of the run knew already: with the same text, or the very page. */
function isKnownIn(start: AppMap): (page: MapPage) => boolean {
  const contents = new Set(start.pages.map(contentOf))
  const ids = new Set(start.pages.map((p) => p.pageId))
  return (page) => ids.has(page.pageId) || contents.has(contentOf(page))
}

/**
 * The text of the map for one item: all of it, or when that is over `maxTokens`, the pages that fit the item best. `start`: the
 * map when the run began. When that fits, it is sent whole for every item, and only the pages seen since are picked from.
 */
export function readMapPages(map: AppMap, item: AssessItem, maxTokens: number, start: AppMap = map): MapReading {
  if (start !== map && costOfAll(start.pages) <= maxTokens) {
    const isKnown = isKnownIn(start)
    const later = readMapPages({ ...map, pages: map.pages.filter((p) => !isKnown(p)) }, item, MAP_MAX_LATER_TOKENS)
    return { passages: [...map.pages.filter(isKnown).flatMap((p) => [...p.passages]), ...later.passages], leftOut: later.leftOut, start }
  }
  if (costOfAll(map.pages) <= maxTokens) return { passages: map.pages.flatMap((p) => [...p.passages]), leftOut: [] }
  const ranked = rankPages(queryOf(item), map.pages.map((p) => ({ pageId: p.pageId, accountKey: p.account ?? '', passages: [...p.passages] })))
  let used = 0
  const read = ranked.filter((page) => {
    const cost = costOf(page)
    if (used + cost > maxTokens) return false
    used += cost
    return true
  })
  const readIds = new Set(read.map((p) => p.pageId))
  return { passages: read.flatMap((p) => p.passages), leftOut: map.pages.filter((p) => !readIds.has(p.pageId)) }
}
