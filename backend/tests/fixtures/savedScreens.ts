import { SYSTEM_STEP, sweepDetail } from '../../src/features/evidence/appSteps.js'
import type { AppRepository } from '../../src/features/evidence/appRepository.js'
import type { AppStep, AppStepOutcome, TestAccount } from '../../src/features/evidence/appTypes.js'
import type { EvidenceRepository } from '../../src/features/evidence/repository.js'

/** What a run that saves an app's screens leaves behind, made by hand: quicker than walking the practice app. */
export interface SavedStores {
  repo: EvidenceRepository
  appRepo: AppRepository
}

export interface SavedPage {
  /** Its path on the app's site, or a whole address. */
  at: string
  title?: string
  texts?: readonly string[]
  outcome?: AppStepOutcome
}

export const SAVED_APP = 'https://www.app.test'

const addressOf = (at: string): string => new URL(at, SAVED_APP).href

/** One page with its text, as a step's page or a help page is stored. `line`: the step's own line, its first passage. */
async function addPage({ repo }: SavedStores, runId: string, { at, title, texts = [] }: SavedPage, line: string | null): Promise<string> {
  const page = await repo.addPage(runId, {
    url: addressOf(at),
    finalUrl: null,
    httpStatus: 200,
    accessStatus: 'ok',
    accessDetail: null,
    title: title ?? at,
    text: texts.join('\n'),
    accessibilitySnapshot: null,
    screenshotPath: `shots/${encodeURIComponent(at)}.jpg`,
    contentHash: null,
  })
  const passages = [...(line === null ? [] : [{ position: 0, kind: 'text' as const, text: line }]), ...texts.map((text, i) => ({ position: i + 1, kind: 'text' as const, text }))]
  await repo.addPassages(page.id, passages)
  return page.id
}

const nextPosition = async ({ appRepo }: SavedStores, runId: string): Promise<number> => ((await appRepo.listSteps(runId)).at(-1)?.position ?? 0) + 1

/** Saves these pages under the account, as its walk in that run does. */
export async function savePages(stores: SavedStores, runId: string, who: Pick<TestAccount, 'id' | 'label'>, pages: readonly SavedPage[]): Promise<AppStep[]> {
  const steps: AppStep[] = []
  for (const page of pages) {
    const position = await nextPosition(stores, runId)
    const line = `Step ${position} (${who.label}): opened ${page.at}`
    steps.push(
      await stores.appRepo.addStep({
        runId,
        itemId: null,
        position,
        accountId: who.id,
        accountLabel: who.label,
        action: { type: 'open_link', url: addressOf(page.at) },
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
export async function saveSweep(stores: SavedStores, runId: string, who: Pick<TestAccount, 'id' | 'label'>, sections: readonly string[], at = '/settings'): Promise<AppStep> {
  const position = await nextPosition(stores, runId)
  const line = `Step ${position} (${who.label}): checked the settings sections → ${sweepDetail([...sections], [])}`
  return stores.appRepo.addStep({
    runId,
    itemId: null,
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
