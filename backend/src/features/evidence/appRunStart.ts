/** Starting an app run: the AI checks the picked checklist items inside the platform's web app. */
import { ALL_NEED_RECONNECTING } from './appConnection.js'
import type { AppRepository } from './appRepository.js'
import { hasSignInWindow, WINDOW_OPEN } from './appSignInLive.js'
import { APP_MAX_ITEMS_PER_RUN, APP_PROMPT_VERSION } from './config.js'
import { createAndQueue, type Prepared, type RunStartDeps, type StartOutcome } from './runStart.js'

const refusal = (error: string, status: 400 | 409 = 400): Prepared => ({ refusal: { ok: false, status, error } })

/**
 * Checks what an app run needs, then creates and queues it under the project's lock, with the same
 * locked-audit, active-run and daily-cap refusals as a pages run. The picked items are stored in
 * checklist order.
 */
export function startAppRun(
  deps: RunStartDeps & { appRepo: AppRepository },
  projectId: string,
  userId: string,
  itemIds: string[],
): Promise<StartOutcome> {
  return createAndQueue(deps, { projectId, userId, scope: 'all' }, async () => {
    // Asked here, under the lock: a window opens under it too, so none can open in between.
    if (hasSignInWindow(projectId)) return refusal(WINDOW_OPEN, 409)
    if ((await deps.appRepo.getAppSource(projectId)) === null) return refusal('Save the app address before starting an app run.')
    const accounts = await deps.appRepo.listTestAccounts(projectId)
    if (accounts.length === 0) return refusal('Add at least one test account before starting an app run.')
    if (accounts.every((a) => a.connection === 'needs_reconnect')) return refusal(ALL_NEED_RECONNECTING, 409)
    const picked = new Set(itemIds)
    if (picked.size === 0) return refusal('Pick at least one checklist item to check in the app.')
    if (picked.size > APP_MAX_ITEMS_PER_RUN) return refusal(`Pick at most ${APP_MAX_ITEMS_PER_RUN} items for one app run.`)
    const checklist = await deps.audit.listChecklistItems(projectId)
    const known = new Set(checklist.map((i) => i.id))
    if ([...picked].some((id) => !known.has(id))) return refusal('One of the picked items is not on this checklist.')
    return {
      source: 'app',
      checkedItemIds: checklist.filter((i) => picked.has(i.id)).map((i) => i.id),
      promptVersion: APP_PROMPT_VERSION,
    }
  })
}
