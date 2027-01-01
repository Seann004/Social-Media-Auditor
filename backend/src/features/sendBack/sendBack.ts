/** The head auditor sends chosen questions back to the auditors who answered them, each with a note. */
import type { WorkRepository, StoredWork } from '../assignments/repository.js'
import { SendBackError, type NewSendBack, type ProjectGate, type SendBackRepository } from './repository.js'
import type { SendBackRequest, SendBackRow, SendBackViewer } from './types.js'

export const MAX_NOTE = 1000
export const MAX_QUESTIONS = 200

const IN_REVIEW = 'pending_review'
const APPROVED = 'approved'

export interface SendBackDeps {
  rows: SendBackRepository
  work: Pick<WorkRepository, 'load' | 'items' | 'answers' | 'reopenParts'>
  project: ProjectGate
  /** Display names by user, for the messages that name an auditor. */
  names: (userIds: readonly string[]) => Promise<ReadonlyMap<string, string>>
  /** Tells one auditor how many questions came back to them. May throw: the send-back stands anyway. */
  tell: (projectId: string, userId: string, projectTitle: string, count: number, sentAt: string) => Promise<void>
  now?: () => Date
}

export interface SendBackResult {
  /** The auditors it went to, in the order of the questions. */
  sentTo: string[]
  /** How many questions went back. */
  count: number
}

export interface SendBack {
  send(projectId: string, sentBy: string, requests: readonly SendBackRequest[]): Promise<SendBackResult>
  /** The head auditor reads every send-back of the project; an auditor only their own. */
  listFor(projectId: string, viewer: SendBackViewer): Promise<SendBackRow[]>
  /** The auditor submitted again: their open send-backs in the project are answered. */
  answered(projectId: string, userId: string): Promise<void>
}

const plural = (n: number, word: string): string => `${n} ${n === 1 ? word : `${word}s`}`

function cleanRequests(requests: readonly SendBackRequest[]): SendBackRequest[] {
  if (requests.length === 0) throw new SendBackError('Choose at least one question to send back.', 400)
  if (requests.length > MAX_QUESTIONS) throw new SendBackError(`Send back at most ${MAX_QUESTIONS} questions at once.`, 400)
  const seen = new Set<string>()
  return requests.map(({ itemId, note }) => {
    const text = note.trim()
    if (text.length === 0) throw new SendBackError('Write a note on every question you send back, so the auditor knows what to look at.', 400)
    if (text.length > MAX_NOTE) throw new SendBackError(`A note can be at most ${MAX_NOTE.toLocaleString('en')} characters.`, 400)
    if (seen.has(itemId)) throw new SendBackError('A question is in the list more than once.', 400)
    seen.add(itemId)
    return { itemId, note: text }
  })
}

/** Who answers each question: its assignees in a split audit, everyone with an answer on it otherwise. */
async function recipientsOf(deps: SendBackDeps, projectId: string, work: StoredWork | null, itemIds: readonly string[]): Promise<Map<string, string[]>> {
  const divided = work?.divided === true
  const answers = divided ? [] : await deps.work.answers(projectId)
  const out = new Map<string, string[]>()
  for (const itemId of itemIds) {
    const from = divided ? work!.assignments.filter((a) => a.itemId === itemId) : answers.filter((a) => a.itemId === itemId)
    out.set(itemId, [...new Set(from.map((a) => a.userId))])
  }
  const unanswered = [...out.values()].filter((people) => people.length === 0).length
  if (unanswered > 0) throw new SendBackError(`Nobody has answered ${unanswered === 1 ? 'one of these questions' : `${unanswered} of these questions`} yet, so there is no one to send ${unanswered === 1 ? 'it' : 'them'} back to.`, 400)
  return out
}

async function checkOpenToSendBack(deps: SendBackDeps, work: StoredWork | null, status: string, people: readonly string[]): Promise<void> {
  if (work?.divided !== true) {
    if (status !== IN_REVIEW) throw new SendBackError("This audit isn't in review yet. Questions can be sent back only while it is in review.", 409)
    return
  }
  const notIn = people.filter((userId) => !work.submittedBy.includes(userId))
  if (notIn.length === 0) return
  const names = await deps.names(notIn)
  const who = notIn.map((userId) => names.get(userId) ?? 'An auditor').join(', ')
  throw new SendBackError(`${who} hasn't submitted their part yet, so they can still change it themselves.`, 409)
}

export function createSendBack(deps: SendBackDeps): SendBack {
  const now = deps.now ?? (() => new Date())

  return {
    async send(projectId, sentBy, requests) {
      const clean = cleanRequests(requests)
      const info = await deps.project.info(projectId)
      if (info === null) throw new SendBackError('This audit was not found.', 404)
      if (info.headAuditorId !== sentBy) throw new SendBackError("Only this audit's head auditor can send questions back.", 403)
      if (info.submissionStatus === APPROVED) throw new SendBackError('This audit is already approved, so its questions can no longer be sent back.', 409)

      const on = new Set((await deps.work.items(projectId)).filter((i) => i.on).map((i) => i.itemId))
      if (clean.some((r) => !on.has(r.itemId))) throw new SendBackError('One of these questions is not in this audit.', 400)

      const work = await deps.work.load(projectId)
      const recipients = await recipientsOf(deps, projectId, work, clean.map((r) => r.itemId))
      const people = [...new Set([...recipients.values()].flat())]
      await checkOpenToSendBack(deps, work, info.submissionStatus, people)

      const sentAt = now().toISOString()
      const rows: NewSendBack[] = clean.flatMap(({ itemId, note }) => recipients.get(itemId)!.map((userId) => ({ projectId, itemId, userId, sentBy, note, sentAt })))
      await deps.rows.saveOpen(rows)
      if (work?.divided === true) await deps.work.reopenParts(projectId, people)
      if (info.submissionStatus === IN_REVIEW) await deps.project.reopen(projectId)

      for (const userId of people) {
        const count = rows.filter((r) => r.userId === userId).length
        try {
          await deps.tell(projectId, userId, info.title, count, sentAt)
        } catch (err) {
          console.error('[send-back] An auditor was not told that questions came back to them:', { projectId, userId, count: plural(count, 'question'), error: err instanceof Error ? err.message : 'unknown' })
        }
      }
      return { sentTo: people, count: clean.length }
    },

    async listFor(projectId, viewer) {
      return deps.rows.list(projectId, viewer.isHead ? undefined : viewer.userId)
    },

    async answered(projectId, userId) {
      await deps.rows.markAnswered(projectId, userId, now().toISOString())
    },
  }
}
