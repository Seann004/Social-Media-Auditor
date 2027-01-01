/**
 * An app may show an account one version of its settings today and another tomorrow, each with settings that the other lacks.
 * This finds the settings pages of an account's other visits that hold what its newest walk doesn't, and tells a page that is
 * shown in another version from one that has changed.
 */
import type { AuditMemory } from './appAuditItem.js'
import { collectStateOf, isScreenSaved, markOf } from './appCollect.js'
import { groupByPage, STEP_LINE_POSITION } from './appJudge.js'
import { stepsOfWalks, withoutChanged, type LibraryDeps, type SavedScreens, type SavedWalk } from './appLibrary.js'
import type { ProjectSetup } from './appSharedSetup.js'
import { isFullSweep, pathOf } from './appSteps.js'
import type { AppStep } from './appTypes.js'
import { COLLECT_RUNS_READ, OTHER_VERSION_WORDS, OTHER_VISITS_READ, SCREENS_FRESH_MS } from './config.js'
import type { EvidenceRepository } from './repository.js'
import type { Passage } from './types.js'

/** What a page holds, without the state of its controls: the same setting switched on or off is the same content. */
export interface PageContent {
  /** The named controls that hold a setting. */
  settings: ReadonlySet<string>
  words: ReadonlySet<string>
}

const WORD = /\p{L}{3,}/gu
const CONTROL = /^e\d+ (\S+) "([^"]*)"/
const SETTING_ROLES: readonly string[] = ['switch', 'checkbox', 'radio', 'menuitemcheckbox', 'menuitemradio', 'combobox', 'slider', 'spinbutton']

const wordsIn = (text: string): string[] => text.toLowerCase().match(WORD) ?? []

export function contentOf(passages: readonly Pick<Passage, 'kind' | 'position' | 'text'>[]): PageContent {
  const own = passages.filter((p) => p.position !== STEP_LINE_POSITION)
  const controls = own.filter((p) => p.kind === 'controls').flatMap((p) => p.text.split('\n').flatMap((line) => [CONTROL.exec(line)?.slice(1) ?? []].filter((c) => c.length > 0)))
  const names = controls.map(([, name]) => name as string)
  return {
    settings: new Set(controls.filter(([role]) => SETTING_ROLES.includes(role as string)).map(([role, name]) => `${role} ${(name as string).toLowerCase().replace(/\d+/g, '#')}`)),
    words: new Set([...own.filter((p) => p.kind !== 'controls').map((p) => p.text), ...names].flatMap(wordsIn)),
  }
}

const missingIn = (from: ReadonlySet<string>, other: ReadonlySet<string>): number => [...from].filter((x) => !other.has(x)).length
const union = (contents: readonly PageContent[]): PageContent => ({
  settings: new Set(contents.flatMap((c) => [...c.settings])),
  words: new Set(contents.flatMap((c) => [...c.words])),
})

/** Whether the page shows something the others don't: a setting of its own, or more words than another value of a setting takes. */
export const addsTo = (page: PageContent, others: PageContent): boolean =>
  missingIn(page.settings, others.settings) > 0 || missingIn(page.words, others.words) >= OTHER_VERSION_WORDS

const distance = (a: PageContent, b: PageContent): number =>
  missingIn(a.settings, b.settings) + missingIn(b.settings, a.settings) + missingIn(a.words, b.words) + missingIn(b.words, a.words)

/**
 * The steps that were opened as settings: those before the record that all settings were opened, since the app's main pages come
 * after it. The start page, where a walk begins, is none of them.
 */
function settingsSteps(walk: Pick<SavedWalk, 'steps'>): AppStep[] {
  const end = walk.steps.findIndex(isFullSweep)
  return end === -1 ? [] : walk.steps.slice(0, end)
}

interface PagesOf {
  pathOfStep: (step: AppStep) => string
  contentOfStep: (step: AppStep) => PageContent
}

async function pathsOf(repo: EvidenceRepository, steps: readonly AppStep[]): Promise<(step: AppStep) => string> {
  const pages = await repo.getPageSummaries(steps.flatMap((s) => s.pageId ?? []))
  const paths = new Map(pages.map((p) => [p.id, pathOf(p.finalUrl ?? p.url)]))
  return (s) => paths.get(s.pageId ?? '') ?? ''
}

async function readPages(repo: EvidenceRepository, steps: readonly AppStep[], isWanted: (path: string) => boolean): Promise<PagesOf & { steps: AppStep[] }> {
  const pathOfStep = await pathsOf(repo, steps)
  const wanted = steps.filter((s) => isWanted(pathOfStep(s)))
  const texts = groupByPage(wanted.length === 0 ? [] : await repo.listPassagesOfPages(wanted.map((s) => s.pageId as string)))
  const contents = new Map(wanted.map((s) => [s.pageId, contentOf(texts.get(s.pageId as string) ?? [])]))
  return { steps: wanted, pathOfStep, contentOfStep: (s) => contents.get(s.pageId) as PageContent }
}

type Known = ReadonlyMap<string, PageContent>

/** The steps whose page adds something to what is known of its address, and what is known with them. */
function pickAdding({ steps, pathOfStep, contentOfStep }: PagesOf & { steps: readonly AppStep[] }, known: Known): { picked: AppStep[]; known: Known } {
  return steps.reduce<{ picked: AppStep[]; known: Known }>(
    (now, step) => {
      const [path, content] = [pathOfStep(step), contentOfStep(step)]
      const before = now.known.get(path)
      // An address that the newest walk didn't open may be gone from the app.
      if (before === undefined || !addsTo(content, before)) return now
      return { picked: [...now.picked, step], known: new Map([...now.known, [path, union([before, content])]]) }
    },
    { picked: [], known },
  )
}

/** What the account's earlier visits of the last week showed of the settings besides this walk, the latest visit last. */
async function otherVisitsOf(deps: LibraryDeps, projectId: string, { source, accounts }: Pick<ProjectSetup, 'source' | 'accounts'>, walk: SavedWalk, now: number): Promise<AppStep[]> {
  const who = accounts.find((a) => a.id === walk.accountId)
  if (who === undefined || settingsSteps(walk).length === 0) return []
  const runs = await deps.repo.listCollectRuns(projectId, COLLECT_RUNS_READ)
  const own = runs.find((r) => r.id === walk.runId)
  const mark = markOf(who, source)
  const earlier = runs.filter(
    (r) => own !== undefined && Date.parse(r.createdAt) < Date.parse(own.createdAt) && now - Date.parse(r.createdAt) < SCREENS_FRESH_MS && collectStateOf(r).marks[who.id] === mark,
  )
  if (earlier.length === 0) return []

  const starts = new Set(['/', pathOf(source.appUrl)])
  const newest = await readPages(deps.repo, settingsSteps(walk), (path) => path !== '' && !starts.has(path))
  const paths = new Set(newest.steps.map(newest.pathOfStep))
  let known: Known = new Map([...paths].map((path) => [path, union(newest.steps.filter((s) => newest.pathOfStep(s) === path).map(newest.contentOfStep))]))
  let found: AppStep[] = []
  // One visit at a time: a small server holds the text of one.
  for (const run of earlier.slice(0, OTHER_VISITS_READ)) {
    const steps = (await deps.appRepo.listSteps(run.id)).filter((s) => s.accountId === who.id && isScreenSaved(s))
    const seen = (await withoutChanged(deps, run.id, who.id, steps)).filter((s) => !isFullSweep(s))
    const more = pickAdding(await readPages(deps.repo, seen, (path) => paths.has(path)), known)
    known = more.known
    found = [...more.picked.map((s) => ({ ...s, accountLabel: who.label })), ...found]
  }
  return found
}

/** The saved screens, each walk with what the account's other visits showed of the settings besides it. */
export async function withOtherVisits(deps: LibraryDeps, projectId: string, setup: Pick<ProjectSetup, 'source' | 'accounts'>, screens: SavedScreens, now: number): Promise<SavedScreens> {
  let walks: SavedWalk[] = []
  for (const walk of screens.walks) walks = [...walks, { ...walk, otherVisits: await otherVisitsOf(deps, projectId, setup, walk, now) }]
  return { ...screens, walks }
}

export interface LivePage {
  /** The step that saved the page, and the quotes that aren't on it now. */
  step: AppStep
  quotes: readonly string[]
  /** The page as it is now. */
  passages: readonly Pick<Passage, 'kind' | 'position' | 'text'>[]
}

/**
 * Whether the app shows the page in another version now, one that another visit saved, so that the quotes aren't gone: the page
 * is then more like that one than like the page the quotes are from. A setting with another value leaves it like its own page.
 */
export async function isOtherVersion(repo: EvidenceRepository, { screens, visited, passages: texts, outdated }: AuditMemory, { step, quotes, passages }: LivePage): Promise<boolean> {
  const live = contentOf(passages)
  if (quotes.flatMap(wordsIn).every((word) => live.words.has(word))) return false
  const others = [...stepsOfWalks(screens.walks), ...visited].filter((s) => s.accountId === step.accountId && s.runId !== step.runId && !isFullSweep(s) && outdated?.has(s.pageId ?? '') !== true)
  const pathOfStep = await pathsOf(repo, [step, ...others])
  const textOf = (s: AppStep): PageContent => contentOf(texts.get(s.pageId ?? '') ?? [])
  const toOwn = distance(live, textOf(step))
  return others.some((s) => pathOfStep(s) === pathOfStep(step) && distance(live, textOf(s)) < toOwn)
}
