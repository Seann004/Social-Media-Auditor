/**
 * An app's saved screens, as an audit reads them instead of opening the app: for each account those of its newest complete walk
 * (see appCollect), and of these the ones that fit a checklist item.
 */
import { withoutChrome } from './appChrome.js'
import { collectStateOf, isScreenSaved, markOf, type CollectState } from './appCollect.js'
import { STEP_LINE_POSITION } from './appJudge.js'
import { rankPages } from './appRelevance.js'
import type { AppRepository } from './appRepository.js'
import type { ProjectSetup } from './appSharedSetup.js'
import { isFullSweep, pathOf } from './appSteps.js'
import type { AppSource, AppStep, TestAccount } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { APP_RUN_MEMORY_PAGES, COLLECT_RUNS_READ, SCREENS_FRESH_MS, SCREENS_RETRY_MS } from './config.js'
import type { EvidenceRepository } from './repository.js'
import { queryOf } from './runnerAssess.js'
import type { EvidenceRun, Passage } from './types.js'

export interface SavedWalk {
  accountId: string
  runId: string
  /** When the last of its screens was saved. */
  savedAt: string
  /** Whether the walk opened everything it should have. */
  isComplete: boolean
  /** When the account's newest walk began: this one, or a later one that was cut short. */
  triedAt: string
  steps: AppStep[]
  /** Settings pages as the app showed them on earlier visits, where they hold what this walk's don't. None until withOtherVisits. */
  otherVisits: AppStep[]
}

/** Every saved step, the newest visit of an account last. */
export const stepsOfWalks = (walks: readonly SavedWalk[]): AppStep[] => walks.flatMap((w) => [...w.otherVisits, ...w.steps])

export interface SavedScreens {
  /** At most one per account, in the order of the accounts. */
  walks: SavedWalk[]
  /** The runs these walks are of, newest first. */
  runIds: string[]
  /** The settings sections that a visit needn't open again, as a check takes them (sweptSettings): those of the complete walks. */
  swept: ReadonlySet<string>
  /** When the oldest account's screens were saved. */
  oldest: string | null
  /** The screens, without the records that all settings were opened. */
  pageCount: number
}

export interface LibraryDeps {
  repo: EvidenceRepository
  appRepo: AppRepository
}

interface Saving {
  run: EvidenceRun
  state: CollectState
}

type StepsOfRun = (runId: string) => Promise<AppStep[]>

/** The steps of each run, read once however many accounts it walked. */
function stepsOfRuns(appRepo: AppRepository): StepsOfRun {
  let known: ReadonlyMap<string, Promise<AppStep[]>> = new Map()
  return (runId) => {
    const steps = known.get(runId) ?? appRepo.listSteps(runId)
    known = new Map([...known, [runId, steps]])
    return steps
  }
}

/** The steps without those whose page shows a setting that the walk itself changed: it was put back afterwards. */
export async function withoutChanged({ repo, appRepo }: LibraryDeps, runId: string, accountId: string, steps: AppStep[]): Promise<AppStep[]> {
  const changed = (await appRepo.listChanges(runId)).filter((c) => c.accountId === accountId).map((c) => pathOf(c.pageUrl))
  if (changed.length === 0) return steps
  const pages = await repo.listPageSummaries(runId)
  const touched = new Set(pages.filter((p) => [p.url, p.finalUrl ?? p.url].some((url) => changed.includes(pathOf(url)))).map((p) => p.id))
  return steps.filter((s) => isFullSweep(s) || !touched.has(s.pageId as string))
}

/** The account's newest complete walk, or without one the newest that saved a screen. `savings`: newest first. */
async function newestWalkOf(deps: LibraryDeps, savings: readonly Saving[], who: TestAccount, mark: string, stepsOf: StepsOfRun): Promise<SavedWalk | null> {
  const tried = savings.filter(({ state }) => state.marks[who.id] === mark)
  const isComplete = ({ state }: Saving): boolean => state.walked.includes(who.id) && state.notes[who.id] === undefined
  for (const saving of [...tried.filter(isComplete), ...tried.filter((s) => !isComplete(s))]) {
    const own = (await stepsOf(saving.run.id)).filter((s) => s.accountId === who.id && isScreenSaved(s))
    const last = own.at(-1)
    if (last === undefined) continue
    return {
      accountId: who.id,
      runId: saving.run.id,
      savedAt: last.createdAt,
      isComplete: isComplete(saving),
      triedAt: (tried[0] as Saving).run.createdAt,
      steps: (await withoutChanged(deps, saving.run.id, who.id, own)).map((s) => ({ ...s, accountLabel: who.label })),
      otherVisits: [],
    }
  }
  return null
}

const oldestOf = (times: readonly string[]): string | null => [...times].sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null

/** The runs that saved screens with these accounts, newest first: the project's own, and those of the project that holds the accounts. */
export async function savingRunsOf({ repo }: Pick<LibraryDeps, 'repo'>, projectId: string, { projectId: holderId }: Pick<AppSource, 'projectId'>): Promise<EvidenceRun[]> {
  const runs = (await Promise.all([...new Set([projectId, holderId])].map((id) => repo.listCollectRuns(id, COLLECT_RUNS_READ)))).flat()
  return [...runs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, COLLECT_RUNS_READ)
}

/** The saved screens of the project's accounts. Those of an account that needs reconnecting stay in use. */
export async function savedScreensOf(deps: LibraryDeps, projectId: string, { source, accounts }: Pick<ProjectSetup, 'source' | 'accounts'>): Promise<SavedScreens> {
  const savings = (await savingRunsOf(deps, projectId, source)).map((run) => ({ run, state: collectStateOf(run) }))
  const stepsOf = stepsOfRuns(deps.appRepo)
  const walks = (await Promise.all(accounts.map((who) => newestWalkOf(deps, savings, who, markOf(who, source), stepsOf)))).flatMap((walk) => walk ?? [])
  // After a walk that was cut short a section is missing. A visit opens them all, or it would say so without having seen that one.
  const sweptBy = ({ runId, accountId, isComplete }: SavedWalk): string[] =>
    savings.flatMap(({ run, state }) => (isComplete && run.id === runId ? state.swept.filter((key) => key.startsWith(`${accountId}|`)) : []))
  return {
    walks,
    runIds: savings.map(({ run }) => run.id).filter((id) => walks.some((w) => w.runId === id)),
    swept: new Set(walks.flatMap(sweptBy)),
    oldest: oldestOf(walks.map((w) => w.savedAt)),
    pageCount: walks.flatMap((w) => w.steps).filter((s) => !isFullSweep(s)).length,
  }
}

/**
 * Whether an audit can start from these screens, or they are saved again first. A walk that was cut short today isn't
 * repeated today: what stopped it would stop it again.
 */
export function areFresh({ walks }: Pick<SavedScreens, 'walks'>, connectedIds: readonly string[], now: number): boolean {
  return connectedIds.every((id) => {
    const walk = walks.find((w) => w.accountId === id)
    if (walk === undefined) return false
    return (walk.isComplete && now - Date.parse(walk.savedAt) < SCREENS_FRESH_MS) || now - Date.parse(walk.triedAt) < SCREENS_RETRY_MS
  })
}

/**
 * The saved screens an item is judged from: every record that an account's settings were all opened, then up to `max` screens,
 * the one that fits the item best last, nearest to the question. `passages`: the text of each screen, by page.
 */
export function pickSavedScreens(item: AssessItem, steps: readonly AppStep[], passages: ReadonlyMap<string, readonly Passage[]>, max: number = APP_RUN_MEMORY_PAGES): AppStep[] {
  const screens = new Map(steps.flatMap((s): Array<[string, AppStep]> => (s.pageId === null || isFullSweep(s) ? [] : [[s.pageId, s]])))
  const pages = [...screens].flatMap(([pageId, { accountLabel }]) => {
    const texts = (passages.get(pageId) ?? []).filter((p) => p.position !== STEP_LINE_POSITION)
    return texts.length === 0 ? [] : [{ pageId, accountKey: accountLabel ?? '', passages: texts }]
  })
  const best = rankPages(queryOf(item), withoutChrome(pages)).slice(0, max)
  return [...steps.filter(isFullSweep), ...best.reverse().flatMap(({ pageId }) => screens.get(pageId) ?? [])]
}
