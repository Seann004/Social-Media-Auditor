import type { SubmissionStatus } from '../../types'

/** One item that one auditor does. */
export interface Assignment {
  itemId: string
  userId: string
}

export interface WorkItem {
  itemId: string
  guidelineId: string
  category: string
  /** False for an item that is switched off: it is kept, but nobody audits it. */
  on: boolean
  code: string | null
  reference: string | null
  text: string
}

/** The work of a project as its head auditor sees it. */
export interface HeadWork {
  available: true
  /** False until the first save: everyone does everything then. */
  divided: boolean
  revision: number
  items: WorkItem[]
  assignments: Assignment[]
  submittedBy: string[]
  submissionStatus: SubmissionStatus
}

/** The work of a project as one of its auditors sees it: only about their own part. */
export interface AuditorWork {
  available: true
  divided: boolean
  myItemCount: number
  mySubmittedAt: string | null
  /** Own items that someone else does too. */
  sharedItemIds: string[]
  /** Auditors whose part is not in yet. */
  waitingFor: string[]
  /** Items that are on and that nobody does. */
  unassigned: number
}

/** `available: false` is a server or a database without this feature. */
export type Work = HeadWork | AuditorWork | { available: false }

export interface WorkChange {
  revision: number
  assignments: Assignment[]
  off: string[]
  on: string[]
}

/** What a change would do, worked out by the server before anything is saved. */
export interface ChangeEffects {
  stopCounting: Assignment[]
  countAgain: Assignment[]
  reopen: string[]
  lookAgain: string[]
  unassigned: string[]
}

export const isHeadWork = (work: Work | null): work is HeadWork => work !== null && work.available && 'items' in work
export const isAuditorWork = (work: Work | null): work is AuditorWork => work !== null && work.available && 'myItemCount' in work
