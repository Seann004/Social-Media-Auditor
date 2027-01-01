/** What an auditor's AI checks cover, and what the AI panel shows them, in a divided project: their own items. */
import type { AuditData, OwnPart } from './auditData.js'
import type { EvidenceRepository } from './repository.js'
import { refuse, type Refusal } from './runStart.js'
import type { Decision, EvidenceRun, Suggestion } from './types.js'

const NOTHING_ASSIGNED = 'Nothing is assigned to you in this project.'
const PART_SUBMITTED = 'You have submitted your part. Ask the head auditor to send it back.'
const PICKED_NOT_OWN = 'One of the picked items is not assigned to you any more.'

const EVERYTHING: OwnPart = { itemIds: null, sharedItemIds: new Set(), submitted: false, seesWhole: true }

type PartReader = Pick<AuditData, 'getOwnPart'>

export const ownPartFor = async (audit: PartReader, projectId: string, userId: string): Promise<OwnPart> =>
  (await audit.getOwnPart?.(projectId, userId)) ?? EVERYTHING

/** The items a check by this auditor may cover, in the checklist's order. Null: every item. */
export type OwnItems = { refusal: Refusal } | { refusal: null; itemIds: string[] | null }

export async function ownItemsToCheck(audit: PartReader & Pick<AuditData, 'listChecklistItems'>, projectId: string, userId: string): Promise<OwnItems> {
  const { itemIds: own, submitted } = await ownPartFor(audit, projectId, userId)
  if (own === null) return { refusal: null, itemIds: null }
  if (submitted) return { refusal: refuse(409, PART_SUBMITTED) }
  const itemIds = (await audit.listChecklistItems(projectId)).map((i) => i.id).filter((id) => own.has(id))
  return itemIds.length === 0 ? { refusal: refuse(409, NOTHING_ASSIGNED) } : { refusal: null, itemIds }
}

/** Why these picked items can't be checked by an auditor who has only `own`, or null. */
export function notOwnRefusal(picked: Iterable<string>, own: readonly string[] | null): Refusal | null {
  if (own === null) return null
  const has = new Set(own)
  return [...picked].every((id) => has.has(id)) ? null : refuse(403, PICKED_NOT_OWN)
}

/** The items of `own` that the last audit left, or that it was not about and the AI has said nothing of since. */
export async function unfinishedOwn(repo: EvidenceRepository, projectId: string, own: readonly string[]): Promise<string[]> {
  const last = await repo.latestAudit(projectId)
  if (last === null) return []
  const results = await repo.latestResultRun(projectId)
  const answered = new Set((results === null ? [] : await repo.listSuggestions(results.id)).map((s) => s.itemId))
  return own.filter((id) => last.uncheckedItemIds.includes(id) || (!last.checkedItemIds.includes(id) && !answered.has(id)))
}

export const ownSuggestions = (part: OwnPart, found: Suggestion[]): Suggestion[] =>
  part.seesWhole || part.itemIds === null ? found : found.filter((s) => part.itemIds!.has(s.itemId))

/**
 * Whether the person may see this decision before approval. A match says what somebody answered, so on a
 * shared item it would give the other auditor's answer away.
 */
export function maySeeDecision(part: OwnPart, userId: string, decision: Decision): boolean {
  if (part.seesWhole || part.itemIds === null) return true
  if (!part.itemIds.has(decision.itemId)) return false
  if (decision.origin === 'auto_fill') return true
  if (decision.origin === 'auto_match') return !part.sharedItemIds.has(decision.itemId)
  return decision.userId === userId
}

/** The run, naming only the items the person may see. */
export function runForPart(part: OwnPart, run: EvidenceRun): EvidenceRun {
  if (part.seesWhole || part.itemIds === null) return run
  const own = (ids: string[]): string[] => ids.filter((id) => part.itemIds!.has(id))
  return { ...run, checkedItemIds: own(run.checkedItemIds), uncheckedItemIds: own(run.uncheckedItemIds) }
}
