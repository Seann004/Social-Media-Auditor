import { markOf, type CollectState } from '../../src/features/evidence/appCollect.js'
import { SYSTEM_STEP, sweepDetail } from '../../src/features/evidence/appSteps.js'
import type { AppRepository } from '../../src/features/evidence/appRepository.js'
import type { AppAction, AppSource, AppStep, AppStepOutcome, TestAccount } from '../../src/features/evidence/appTypes.js'
import type { EvidenceRepository, RunPatch, ScreenshotStore } from '../../src/features/evidence/repository.js'
import type { EvidenceRun } from '../../src/features/evidence/types.js'
import { PROJECT_ID } from './appWorld.js'

/** What a run that saves an app's screens leaves behind, made by hand: quicker than walking the practice app. */
export interface SavedStores {
  repo: EvidenceRepository & Pick<ScreenshotStore, 'upload'>
  appRepo: AppRepository
}

export interface SavedPage {
  /** Its path on the app's site, or a whole address. */
  at: string
  title?: string
  texts?: readonly string[]
  /** Its controls, one per line, as a read lists them: `e1 link "Privacy Policy"`. */
  controls?: readonly string[]
  outcome?: AppStepOutcome
  /** What the step did. By default it opened the page. */
  action?: AppAction
  /** What the step's line says at its end. */
  note?: string
  /** Where its address sent the browser on to. */
  movedTo?: string
}

export const SAVED_APP = 'https://www.app.test'

export interface FinishedSaving {
  app: Pick<AppSource, 'appUrl'>
  /** The accounts it walked, as they were then. */
  who: readonly TestAccount[]
  project?: string
  /** How far it came. By default every account's walk is over. */
  state?: Partial<CollectState>
  patch?: RunPatch
}

/** A run that saved an app's screens and is over. Its screens are added with savePages and saveSweep. */
export async function finishedSaving({ repo }: SavedStores, { app, who, project = PROJECT_ID, state, patch }: FinishedSaving): Promise<EvidenceRun> {
  const run = await repo.createRun({ projectId: project, startedBy: null, scope: 'all', source: 'app', kind: 'collect', server: 'local:test' })
  const kept: CollectState = {
    walked: who.map((a) => a.id),
    walking: null,
    tries: {},
    swept: [],
    helpLinks: [],
    helpRead: true,
    notes: {},
    marks: Object.fromEntries(who.map((a) => [a.id, markOf(a, app)])),
    ...state,
  }
  return repo.updateRun(run.id, { status: 'completed', jobState: { ...kept }, ...patch })
}

const addressOf = (at: string): string => new URL(at, SAVED_APP).href

/** One page with its text, as a step's page or a help page is stored. `line`: the step's own line, its first passage. */
async function addPage({ repo }: SavedStores, runId: string, { at, title, texts = [], controls, movedTo }: SavedPage, line: string | null): Promise<string> {
  const screenshotPath = `shots/${encodeURIComponent(at)}.jpg`
  await repo.upload(screenshotPath, Buffer.from('a picture'))
  const page = await repo.addPage(runId, {
    url: addressOf(at),
    finalUrl: movedTo ?? null,
    httpStatus: 200,
    accessStatus: 'ok',
    accessDetail: null,
    title: title ?? at,
    text: texts.join('\n'),
    accessibilitySnapshot: controls?.join('\n') ?? null,
    screenshotPath,
    contentHash: null,
  })
  const passages = [...(line === null ? [] : [{ position: 0, kind: 'text' as const, text: line }]), ...texts.map((text, i) => ({ position: i + 1, kind: 'text' as const, text }))]
  await repo.addPassages(page.id, passages)
  return page.id
}

const nextPosition = async ({ appRepo }: SavedStores, runId: string): Promise<number> => ((await appRepo.listSteps(runId)).at(-1)?.position ?? 0) + 1

/** Saves these pages under the account, as its walk in that run does, or with an item, as a visit for it does. */
export async function savePages(stores: SavedStores, runId: string, who: Pick<TestAccount, 'id' | 'label'>, pages: readonly SavedPage[], itemId: string | null = null): Promise<AppStep[]> {
  const steps: AppStep[] = []
  for (const page of pages) {
    const position = await nextPosition(stores, runId)
    const line = `Step ${position} (${who.label}): opened ${page.at}${page.note === undefined ? '' : ` → ${page.note}`}`
    steps.push(
      await stores.appRepo.addStep({
        runId,
        itemId,
        position,
        accountId: who.id,
        accountLabel: who.label,
        action: page.action ?? { type: 'open_link', url: addressOf(page.at) },
        line,
        outcome: page.outcome ?? 'done',
        refusalReason: null,
        pageId: await addPage(stores, runId, page, line),
      }),
    )
  }
  return steps
}

/** The record that every settings section of the account was opened. */
export async function saveSweep(stores: SavedStores, runId: string, who: Pick<TestAccount, 'id' | 'label'>, sections: readonly string[], at = '/settings', itemId: string | null = null): Promise<AppStep> {
  const position = await nextPosition(stores, runId)
  const line = `Step ${position} (${who.label}): checked the settings sections → ${sweepDetail([...sections], [])}`
  return stores.appRepo.addStep({
    runId,
    itemId,
    position,
    accountId: who.id,
    accountLabel: who.label,
    action: SYSTEM_STEP,
    line,
    outcome: 'done',
    refusalReason: null,
    pageId: await addPage(stores, runId, { at }, line),
  })
}

/** A help page the run read: a page that no step points to. */
export const saveHelpPage = (stores: SavedStores, runId: string, page: SavedPage): Promise<string> => addPage(stores, runId, page, null)
