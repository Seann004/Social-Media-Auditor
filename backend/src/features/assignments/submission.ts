/** Submitting a part, moving a project to review once every part is in, and sending parts back. */
import { auditorsWithGaps } from './plan.js'
import { WORK_ERRORS, WorkError, type StoredWork } from './repository.js'
import { workRepository as store } from './supabaseRepository.js'

const OPEN: readonly string[] = ['not_submitted', 'rejected']

/** How far the parts of a divided project are. */
export interface PartsState {
  /** Auditors with a part that isn't submitted. */
  waitingFor: string[]
  /** Items that are on and that nobody does. */
  unassigned: number
}

export interface PartSubmission extends PartsState {
  movedToReview: boolean
}

interface Holdings extends PartsState {
  work: StoredWork
  /** The items that are on. */
  on: ReadonlySet<string>
  /** Auditors with an item that is on. */
  holders: ReadonlySet<string>
}

interface Parts extends Holdings {
  /** Those who have not answered all of theirs. */
  gaps: ReadonlySet<string>
}

async function readHoldings(work: StoredWork): Promise<Holdings> {
  const on = new Set((await store.items(work.projectId)).filter((i) => i.on).map((i) => i.itemId))
  const assigned = work.assignments.filter((a) => on.has(a.itemId))
  const holders = new Set(assigned.map((a) => a.userId))
  return {
    work, on, holders,
    waitingFor: [...holders].filter((userId) => !work.submittedBy.includes(userId)),
    unassigned: on.size - new Set(assigned.map((a) => a.itemId)).size,
  }
}

/** Null for a project that isn't divided. */
async function readDivided(projectId: string): Promise<Parts | null> {
  const work = await store.load(projectId)
  if (!work?.divided) return null
  const [holdings, answers] = await Promise.all([readHoldings(work), store.answers(projectId)])
  return { ...holdings, gaps: auditorsWithGaps(work.assignments, answers, holdings.on) }
}

/** For a divided project that was read already. */
export async function partsStateOf(work: StoredWork): Promise<PartsState> {
  const { waitingFor, unassigned } = await readHoldings(work)
  return { waitingFor, unassigned }
}

const isReady = ({ on, unassigned, waitingFor, gaps }: Parts): boolean => on.size > 0 && unassigned === 0 && waitingFor.length === 0 && gaps.size === 0

/** Only when the work is still as it was read: a change meanwhile looks at it again itself. */
const moveIfReady = async (parts: Parts): Promise<boolean> =>
  OPEN.includes(parts.work.submissionStatus) && isReady(parts) && (await store.moveToReview(parts.work))

/** Moves the project to review when every item has an auditor and every part is in. Says whether this call moved it. */
export async function moveToReviewWhenReady(projectId: string): Promise<boolean> {
  const parts = await readDivided(projectId)
  return parts !== null && moveIfReady(parts)
}

/** Submits this auditor's part. Null for a project that isn't divided: it is submitted as a whole. */
export async function submitPart(projectId: string, userId: string): Promise<PartSubmission | null> {
  const before = await readDivided(projectId)
  if (before === null) return null
  if (!OPEN.includes(before.work.submissionStatus)) throw WORK_ERRORS.alreadySubmitted()
  if (!before.holders.has(userId)) throw WORK_ERRORS.nothingAssigned()
  if (before.gaps.has(userId)) throw WORK_ERRORS.unanswered()
  await store.submitPart(projectId, userId)

  const now = await readDivided(projectId)
  if (now === null) throw WORK_ERRORS.notFound()
  // An item was given to them between the look and the submit.
  if (now.gaps.has(userId)) {
    await store.reopenParts(projectId, [userId])
    throw WORK_ERRORS.unanswered()
  }
  // Somebody else's last part may have moved it at the same moment.
  const movedToReview = (await moveIfReady(now)) || (await store.load(projectId))?.submissionStatus === 'pending_review'
  return { movedToReview, waitingFor: now.waitingFor, unassigned: now.unassigned }
}

/** Opens the parts that are sent back: those of `userIds`, or every part when nobody is named. Does nothing in an undivided project. */
export async function sendPartsBack(projectId: string, userIds?: readonly string[]): Promise<void> {
  const work = await store.load(projectId)
  if (!work?.divided) return
  const holders = new Set(work.assignments.map((a) => a.userId))
  if (userIds !== undefined && (userIds.length === 0 || userIds.some((userId) => !holders.has(userId)))) {
    throw new WorkError('Choose whose part to send back.', 400)
  }
  await store.reopenParts(projectId, userIds ?? work.submittedBy)
}

/** Throws when an item of a divided project has no answer that stands. `unsettled`: how many items the score found so. */
export async function assertCanApprove(projectId: string, unsettled: number): Promise<void> {
  const parts = await readDivided(projectId)
  if (parts === null) return
  const again = (await store.toLookAt(projectId)).filter((itemId) => parts.on.has(itemId)).length
  const open = Math.max(unsettled, again)
  if (open > 0) throw WORK_ERRORS.notApprovable(open)
  if (parts.gaps.size > 0) throw WORK_ERRORS.partUnanswered()
}
