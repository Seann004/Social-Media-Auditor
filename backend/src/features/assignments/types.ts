/** One item that one auditor does. */
export interface Assignment {
  itemId: string
  userId: string
}

/** Who does what in a project, and whose part is submitted. */
export interface ProjectWork {
  /** False until the head auditor first saves in Assign work: everyone does everything then. */
  divided: boolean
  /** Goes up with every save, so that a save from an old page can be refused. */
  revision: number
  assignments: readonly Assignment[]
  submittedBy: readonly string[]
}

export interface WorkItem {
  itemId: string
  guidelineId: string
  /** Without the mark of a switched-off item. */
  category: string
  on: boolean
}

export interface WorkChange {
  assignments: readonly Assignment[]
  /** Items to switch off. */
  off: readonly string[]
  /** Items to switch on. */
  on: readonly string[]
}

export interface ChangeEffects {
  stopCounting: Assignment[]
  countAgain: Assignment[]
  /** Auditors whose submitted part opens again. */
  reopen: string[]
  /** Items whose final answer the head auditor must settle again. */
  lookAgain: string[]
  /** Items that are on and that nobody does. */
  unassigned: string[]
}

/** What the rules need to know of a saved answer. */
export interface AnswerRef {
  itemId: string
  userId: string
  filledByAi: boolean
}

export interface Viewer {
  userId: string
  isHead: boolean
}
