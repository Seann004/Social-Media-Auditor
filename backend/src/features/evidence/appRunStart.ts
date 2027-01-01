/** Starting an app run: the AI checks the picked checklist items inside the platform's web app. */
import { lockSetup, rememberSharedSetup, whyNobodyCanBeUsed, type ProjectSetup, type SharedSetupDeps } from './appSharedSetup.js'
import { isWindowInUse } from './appSignInLive.js'
import type { AssessItem } from './assess.js'
import { APP_MAX_ITEMS_PER_RUN, APP_PROMPT_VERSION } from './config.js'
import { lockReason, missingSetup, type SetupAccount } from './itemPlace.js'
import { notOwnRefusal } from './ownPart.js'
import { createUnderLock, NEEDS_CLAUDE, PROJECT_BUSY, type Prepared, type RunStartDeps, type StartOutcome } from './runStart.js'

// For the auditor, who starts the check and can't change the set-up.
const BEING_SIGNED_IN = 'The head auditor is signing in a test account. Try again once they have finished.'
const BEING_SIGNED_IN_ELSEWHERE = 'The head auditor is signing in one of these test accounts in another project. Try again once they have finished.'

type AppRunDeps = RunStartDeps & SharedSetupDeps

const refusal = (error: string, status: 400 | 409 = 400): Prepared => ({ refusal: { ok: false, status, error } })

const ITEM_NAME_CHARS = 80

/** Why one of the picked items can't be checked, or not yet, or null. The page doesn't let them be picked; this holds when it is gone around. */
function itemRefusal(items: readonly AssessItem[], accounts: readonly SetupAccount[]): Prepared | null {
  for (const item of items) {
    const name = `"${(item.name?.trim() || item.text).slice(0, ITEM_NAME_CHARS)}"`
    const lock = lockReason(item.place)
    if (lock !== null) return refusal(`${name} can't be checked: ${lock}`, 409)
    const missing = missingSetup(item.place, accounts)
    if (missing.length > 0) return refusal(`${name} can't be checked yet: it needs ${missing.join(' and ')}.`, 409)
  }
  return null
}

/** Why the app can't be opened for this project now, or null. Asked under the lock: a sign-in window opens under it too. */
async function setupRefusal(deps: AppRunDeps, projectId: string, setup: ProjectSetup | null): Promise<Prepared | null> {
  if (await isWindowInUse(setup?.source.projectId ?? projectId)) return refusal(setup?.shared ? BEING_SIGNED_IN_ELSEWHERE : BEING_SIGNED_IN, 409)
  if (setup === null) {
    const hasAddress = (await deps.appRepo.getAppSource(projectId)) !== null
    return refusal(hasAddress ? 'Ask the head auditor to add a test account.' : 'Ask the head auditor to save the app address.')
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
  const prepare = async (own: string[] | null): Promise<Prepared> => {
    if (deps.hasClaude === false) return refusal(NEEDS_CLAUDE, 409)
    const refused = await setupRefusal(deps, projectId, setup)
    if (refused !== null) return refused
    const picked = new Set(itemIds)
    if (picked.size === 0) return refusal('Pick at least one checklist item to check in the app.')
    if (picked.size > APP_MAX_ITEMS_PER_RUN) return refusal(`Pick at most ${APP_MAX_ITEMS_PER_RUN} items for one app run.`)
    const checklist = await deps.audit.listChecklistItems(projectId)
    const items = checklist.filter((i) => picked.has(i.id))
    if (items.length < picked.size) return refusal('One of the picked items is not on this checklist.')
    const notOwn = notOwnRefusal(picked, own)
    if (notOwn !== null) return { refusal: notOwn }
    const notReady = itemRefusal(items, setup?.accounts ?? [])
    if (notReady !== null) return notReady
    // Before the run is made, so that the project holding the accounts sees from its first moment on that they are in use.
    if (setup !== null) await rememberSharedSetup(deps, projectId, setup, userId)
    return {
      source: 'app',
      checkedItemIds: items.map((i) => i.id),
      promptVersion: APP_PROMPT_VERSION,
    }
  }
  try {
    return await createUnderLock(deps, { projectId, userId, scope: 'all' }, prepare)
  } finally {
    locked.release()
  }
}
