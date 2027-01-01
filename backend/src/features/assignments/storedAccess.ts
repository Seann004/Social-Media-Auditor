/** The rules of access.ts for a project that still has to be read. */
import { checkMayAnswer, ownPartOf, viewOf, type OwnPart, type ProjectView } from './access.js'
import type { StoredWork } from './repository.js'
import { workRepository as store } from './supabaseRepository.js'

/** Throws when this auditor may not change their answer to the item. Gives the work; null without migration 022. */
export async function assertMayAnswer(projectId: string, itemId: string, userId: string): Promise<StoredWork | null> {
  const work = await store.load(projectId)
  if (work !== null) checkMayAnswer(work, itemId, userId)
  return work
}

export async function readOwnPart(projectId: string, userId: string): Promise<OwnPart> {
  return ownPartOf(await store.load(projectId), userId)
}

export async function readView(projectId: string, userId: string): Promise<ProjectView> {
  return viewOf(await store.load(projectId), userId)
}
