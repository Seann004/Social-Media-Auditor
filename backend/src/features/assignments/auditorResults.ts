/** What each auditor did of a project, for its head auditor. */
import { bucketItemStatuses, meanPairwiseKappa, scorePercentage } from '../../services/dbService.js'
import { countedAnswers } from './counting.js'
import type { StoredWork } from './repository.js'
import type { AnswerRef, WorkItem } from './types.js'

export interface AuditorSummary {
  userId: string
  name: string
  /** False for someone who was removed: their answers are kept, and no longer count. */
  onProject: boolean
  assigned: number
  done: number
  compliant: number
  partially: number
  nonCompliant: number
  notApplicable: number
  flagged: number
  /** Null without an answer to score, and until they submit. */
  score: number | null
  /** How far they agree with the others on the items they share. Null without such items. */
  kappa: number | null
  sharedItems: number
  status: 'not_started' | 'in_progress' | 'submitted'
}

export interface ResultRow extends AnswerRef {
  result: string
}

export interface ResultsInput {
  /** Null on a database without migration 022. */
  work: StoredWork | null
  submissionStatus: string
  items: readonly WorkItem[]
  rows: readonly ResultRow[]
  members: readonly string[]
  nameOf: (userId: string) => string
}

const SUBMITTED: readonly string[] = ['pending_review', 'approved']

/** The mean agreement of one auditor with each other who answered the same items. */
function agreementOf(userId: string, rows: readonly ResultRow[]): Pick<AuditorSummary, 'kappa' | 'sharedItems'> {
  const mine = rows.filter((r) => r.userId === userId)
  const others = [...new Set(rows.map((r) => r.userId))].filter((id) => id !== userId)
  const kappas = others.flatMap((id) => meanPairwiseKappa([...mine, ...rows.filter((r) => r.userId === id)]).kappa ?? [])
  if (kappas.length === 0) return { kappa: null, sharedItems: 0 }
  const rated = (list: readonly ResultRow[]) => list.filter((r) => r.result !== 'not_applicable' && r.result !== 'needs_review').map((r) => r.itemId)
  const theirs = new Set(rated(rows.filter((r) => r.userId !== userId)))
  const mean = kappas.reduce((a, b) => a + b, 0) / kappas.length
  return { kappa: Math.round(mean * 1000) / 1000, sharedItems: rated(mine).filter((itemId) => theirs.has(itemId)).length }
}

function figuresOf(mine: readonly ResultRow[]) {
  const count = (result: string): number => mine.filter((r) => r.result === result).length
  const counts = bucketItemStatuses(mine.map((r) => ({ statuses: [r.result] })))
  return {
    done: mine.length,
    compliant: count('compliant'), partially: count('partially'), nonCompliant: count('non_compliant'), notApplicable: count('not_applicable'), flagged: count('needs_review'),
    score: counts.answered > counts.notApplicable ? scorePercentage(counts) : null,
  }
}

export function auditorSummaries({ work, submissionStatus, items, rows, members, nameOf }: ResultsInput): AuditorSummary[] {
  const on = new Set(items.filter((i) => i.on).map((i) => i.itemId))
  const people = rows.filter((r) => !r.filledByAi && on.has(r.itemId))
  const counted = work === null ? people : countedAnswers(people, work)
  const isDivided = work?.divided === true
  const assignedTo = (userId: string): number => (isDivided ? work.assignments.filter((a) => a.userId === userId && on.has(a.itemId)).length : on.size)
  const isIn = (userId: string): boolean => SUBMITTED.includes(submissionStatus) || (isDivided && work.submittedBy.includes(userId))

  // The head auditor sees answers as they are saved; only submitted ones count in a score or an agreement.
  const submitted = counted.filter((r) => isIn(r.userId))
  const current = members.map((userId): AuditorSummary => {
    const figures = figuresOf(counted.filter((r) => r.userId === userId))
    const assigned = assignedTo(userId)
    const status = assigned > 0 && isIn(userId) ? 'submitted' : figures.done > 0 ? 'in_progress' : 'not_started'
    if (status !== 'submitted') return { userId, name: nameOf(userId), onProject: true, assigned, ...figures, score: null, kappa: null, sharedItems: 0, status }
    return { userId, name: nameOf(userId), onProject: true, assigned, ...figures, ...agreementOf(userId, submitted), status }
  })
  const here = new Set(members)
  const gone = [...new Set(people.map((r) => r.userId))].filter((userId) => !here.has(userId))
  const left = gone.map((userId): AuditorSummary => ({
    userId, name: nameOf(userId), onProject: false, assigned: 0, ...figuresOf(people.filter((r) => r.userId === userId)), kappa: null, sharedItems: 0, status: 'in_progress',
  }))
  const byName = (a: AuditorSummary, b: AuditorSummary): number => a.name.localeCompare(b.name)
  return [...current.sort(byName), ...left.sort(byName)]
}
