/** Starting an app run: the AI checks the picked checklist items inside the platform's web app. */
import { lockSetup, rememberSharedSetup, whyNobodyCanBeUsed, type ProjectSetup, type SharedSetupDeps } from './appSharedSetup.js'
import { isWindowInUse, WINDOW_OPEN } from './appSignInLive.js'
import { APP_MAX_ITEMS_PER_RUN, APP_PROMPT_VERSION } from './config.js'
import { createUnderLock, NEEDS_CLAUDE, PROJECT_BUSY, type Prepared, type RunStartDeps, type StartOutcome } from './runStart.js'

const WINDOW_OPEN_ELSEWHERE = 'A sign-in window is open on the project these test accounts belong to. Finish or cancel it there first.'

type AppRunDeps = RunStartDeps & SharedSetupDeps

const refusal = (error: string, status: 400 | 409 = 400): Prepared => ({ refusal: { ok: false, status, error } })

/** Why the app can't be opened for this project now, or null. Asked under the lock: a sign-in window opens under it too. */
async function setupRefusal(deps: AppRunDeps, projectId: string, setup: ProjectSetup | null): Promise<Prepared | null> {
  if (await isWindowInUse(setup?.source.projectId ?? projectId)) return refusal(setup?.shared ? WINDOW_OPEN_ELSEWHERE : WINDOW_OPEN, 409)
  if (setup === null) {
    const hasAddress = (await deps.appRepo.getAppSource(projectId)) !== null
    return refusal(hasAddress ? 'Add at least one test account before starting an app run.' : 'Save the app address before starting an app run.')
  }
  const why = whyNobodyCanBeUsed(setup)
  return why === null ? null : refusal(why, 409)
}

/**
 * Checks what an app run needs, then creates and queues it under the project's lock, with the same
 * locked-audit, active-run and daily-cap refusals as a pages run. The picked items are stored in
 * checklist order. A project that uses another one's test accounts is linked to it from here on.
 */
export async function startAppRun(deps: AppRunDeps, projectId: string, userId: string, itemIds: string[]): Promise<StartOutcome> {
  const locked = await lockSetup(deps, projectId)
  if (locked === null) return { ok: false, status: 409, error: PROJECT_BUSY }
  const { setup } = locked
  const prepare = async (): Promise<Prepared> => {
    if (deps.hasClaude === false) return refusal(NEEDS_CLAUDE, 409)
    const refused = await setupRefusal(deps, projectId, setup)
    if (refused !== null) return refused
    const picked = new Set(itemIds)
    if (picked.size === 0) return refusal('Pick at least one checklist item to check in the app.')
    if (picked.size > APP_MAX_ITEMS_PER_RUN) return refusal(`Pick at most ${APP_MAX_ITEMS_PER_RUN} items for one app run.`)
    const checklist = await deps.audit.listChecklistItems(projectId)
    const known = new Set(checklist.map((i) => i.id))
    if ([...picked].some((id) => !known.has(id))) return refusal('One of the picked items is not on this checklist.')
    // Before the run is made, so that the project holding the accounts sees from its first moment on that they are in use.
    if (setup !== null) await rememberSharedSetup(deps, projectId, setup, userId)
    return {
      source: 'app',
      checkedItemIds: checklist.filter((i) => picked.has(i.id)).map((i) => i.id),
      promptVersion: APP_PROMPT_VERSION,
    }
  }
  try {
    return await createUnderLock(deps, { projectId, userId, scope: 'all' }, prepare)
  } finally {
    locked.release()
  }
}
