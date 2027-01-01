/**
 * Keeps the work of a divided project right when its checklist or its auditors change outside the Assign work tab.
 * In an undivided project, or without migration 022, these do nothing.
 */
import { auditorsWithGaps, assigneesForNewItem } from './plan.js'
import { moveToReviewWhenReady } from './submission.js'
import { workRepository as store } from './supabaseRepository.js'
import type { ProjectWork } from './types.js'

/** A new item goes to those who do every other item of its section. */
export async function giveNewItem(projectId: string, { itemId, guidelineId, category }: { itemId: string; guidelineId: string; category: string }): Promise<void> {
  const work = await store.load(projectId)
  if (!work?.divided) return
  const others = (await store.items(projectId)).filter((i) => i.itemId !== itemId && i.guidelineId === guidelineId && i.category === category)
  const userIds = assigneesForNewItem(work, others)
  await store.assign(projectId, itemId, userIds)
  // Nobody has answered it yet.
  await store.reopenParts(projectId, userIds.filter((userId) => work.submittedBy.includes(userId)))
  await store.raiseRevision(projectId, work.revision)
}

/** After items were switched on or off, or deleted: a submitted part with an unanswered item opens again, and the project may be complete now. */
export async function afterItemsSwitched(projectId: string): Promise<void> {
  const work = await store.load(projectId)
  if (!work?.divided) return
  await store.raiseRevision(projectId, work.revision)
  if (work.submittedBy.length === 0) return
  const [items, answers] = await Promise.all([store.items(projectId), store.answers(projectId)])
  const gaps = auditorsWithGaps(work.assignments, answers, new Set(items.filter((i) => i.on).map((i) => i.itemId)))
  await store.reopenParts(projectId, work.submittedBy.filter((userId) => gaps.has(userId)))
  await moveToReviewWhenReady(projectId)
}

/** After an auditor's answer to these items changed: final answers given before it no longer stand. */
export async function afterAnswersChanged(projectId: string, work: ProjectWork | null, itemIds: readonly string[]): Promise<void> {
  if (work?.divided) await store.lookAgain(projectId, itemIds)
}

/** After auditors were removed from the project: their answers stay, and no longer count. */
export async function afterAuditorsRemoved(projectId: string, userIds: readonly string[]): Promise<void> {
  const work = await store.load(projectId)
  if (!work?.divided || userIds.length === 0) return
  await store.dropAuditors(projectId, userIds)
  await store.raiseRevision(projectId, work.revision)
  await moveToReviewWhenReady(projectId)
}
