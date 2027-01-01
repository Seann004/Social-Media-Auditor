/** What a change of the work does to answers, submitted parts and final answers, before anything is saved. */
import { countedAnswers } from './counting.js'
import type { AnswerRef, Assignment, ChangeEffects, ProjectWork, WorkChange, WorkItem } from './types.js'

export interface WorkNow {
  work: ProjectWork
  items: readonly WorkItem[]
  answers: readonly AnswerRef[]
  /** Items with a final answer of the head auditor. */
  settled: readonly string[]
}

const keyOf = ({ itemId, userId }: Assignment): string => `${itemId}|${userId}`

const onItems = (items: readonly WorkItem[]): ReadonlySet<string> => new Set(items.filter((i) => i.on).map((i) => i.itemId))

/** The items that are on after the change. */
function onAfter(items: readonly WorkItem[], { on, off }: WorkChange): ReadonlySet<string> {
  const turnedOn = new Set(on)
  const turnedOff = new Set(off)
  return onItems(items.map((i) => ({ ...i, on: turnedOff.has(i.itemId) ? false : i.on || turnedOn.has(i.itemId) })))
}

/** The answers of people that count, among the items that are on. */
function peopleCounted(answers: readonly AnswerRef[], work: ProjectWork, on: ReadonlySet<string>): Assignment[] {
  return countedAnswers(answers, work)
    .filter((a) => !a.filledByAi && on.has(a.itemId))
    .map(({ itemId, userId }) => ({ itemId, userId }))
}

const without = (list: readonly Assignment[], others: readonly Assignment[]): Assignment[] => {
  const keys = new Set(others.map(keyOf))
  return list.filter((a) => !keys.has(keyOf(a)))
}

/** Auditors with an item that is on and that they have not answered themselves. */
export function auditorsWithGaps(assignments: readonly Assignment[], answers: readonly AnswerRef[], on: ReadonlySet<string>): ReadonlySet<string> {
  const answered = new Set(answers.filter((a) => !a.filledByAi).map(keyOf))
  return new Set(assignments.filter((a) => on.has(a.itemId) && !answered.has(keyOf(a))).map((a) => a.userId))
}

export function planAssignmentChange({ work, items, answers, settled }: WorkNow, change: WorkChange): ChangeEffects {
  const next: ProjectWork = { ...work, divided: true, assignments: change.assignments }
  const on = onAfter(items, change)
  const before = peopleCounted(answers, work, onItems(items))
  const after = peopleCounted(answers, next, on)
  const gaps = auditorsWithGaps(change.assignments, answers, on)
  // In an undivided project everyone was on every item already.
  const added = new Set(work.divided ? without(change.assignments, work.assignments).map((a) => a.itemId) : [])
  const taken = new Set(change.assignments.map((a) => a.itemId))
  return {
    stopCounting: without(before, after),
    countAgain: without(after, before),
    reopen: work.submittedBy.filter((userId) => gaps.has(userId)),
    lookAgain: settled.filter((itemId) => added.has(itemId)),
    unassigned: items.filter((i) => on.has(i.itemId) && !taken.has(i.itemId)).map((i) => i.itemId),
  }
}

/** Who gets a new item: those who do every other item of its section that is on. */
export function assigneesForNewItem(work: ProjectWork, sectionItems: readonly WorkItem[]): string[] {
  const others = [...onItems(sectionItems)]
  if (!work.divided || others.length === 0) return []
  const held = new Set(work.assignments.map(keyOf))
  return [...new Set(work.assignments.map((a) => a.userId))].filter((userId) => others.every((itemId) => held.has(keyOf({ itemId, userId }))))
}
