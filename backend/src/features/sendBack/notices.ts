/** The notices of this feature: under the website's bell, and by email where that is set up. */
import type { Notice } from '../notifications/notifier.js'

/** The words the audit page uses for each answer. */
const ANSWER_LABELS: Readonly<Record<string, string>> = {
  compliant: 'Yes',
  non_compliant: 'No',
  partially: 'Partially',
  not_applicable: 'N/A',
}

export interface SentBackFacts {
  projectId: string
  userId: string
  title: string
  count: number
  sentAt: string
}

export function sentBackNotice({ projectId, userId, title, count, sentAt }: SentBackFacts): Notice {
  return {
    guidelineId: null,
    kind: 'questions_sent_back',
    title: `The head auditor sent back ${count} ${count === 1 ? 'question' : 'questions'} in ${title}`,
    body: "Open the audit to read the note on each one, change your answer if needed, and submit when you're done.",
    link: `/projects/${projectId}`,
    eventKey: `questions_sent_back:${projectId}:${userId}:${sentAt}`,
  }
}

export interface FlagAnsweredFacts {
  projectId: string
  itemId: string
  userId: string
  title: string
  status: string
  note: string
  /** When the final answer was given, so that a changed one is told again. */
  resolvedAt: string
}

export function flagAnsweredNotice({ projectId, itemId, userId, title, status, note, resolvedAt }: FlagAnsweredFacts): Notice {
  const text = note.trim()
  return {
    guidelineId: null,
    kind: 'flag_answered',
    title: `The head auditor answered a question you flagged in ${title}`,
    body: `Final answer: ${ANSWER_LABELS[status] ?? status}.${text ? ` Note: ${text}` : ''}`,
    link: `/projects/${projectId}`,
    eventKey: `flag_answered:${projectId}:${itemId}:${userId}:${resolvedAt}`,
  }
}
