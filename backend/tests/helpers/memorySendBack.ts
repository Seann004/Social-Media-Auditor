/** In-memory stand-ins for the send-back rules. */
import type { StoredWork } from '../../src/features/assignments/repository.js'
import type { AnswerRef, Assignment } from '../../src/features/assignments/types.js'
import type { ProjectGate, SendBackRepository } from '../../src/features/sendBack/repository.js'
import type { SendBackRow } from '../../src/features/sendBack/types.js'

export function memoryRows(): SendBackRepository & { all: SendBackRow[] } {
  const all: SendBackRow[] = []
  let next = 1
  return {
    all,
    async saveOpen(rows) {
      for (const row of rows) {
        const open = all.findIndex((r) => r.answeredAt === null && r.projectId === row.projectId && r.itemId === row.itemId && r.userId === row.userId)
        if (open >= 0) all.splice(open, 1)
        all.push({ ...row, id: `sb${next++}`, answeredAt: null })
      }
    },
    async list(projectId, userId) {
      return all.filter((r) => r.projectId === projectId && (userId === undefined || r.userId === userId))
    },
    async markAnswered(projectId, userId, at) {
      for (const r of all) if (r.projectId === projectId && r.userId === userId && r.answeredAt === null) r.answeredAt = at
    },
  }
}

export interface ProjectState { title: string; headAuditorId: string | null; submissionStatus: string }

export function memoryProject(state: ProjectState | null): ProjectGate & { state: ProjectState | null; reopened: number } {
  const gate = {
    state,
    reopened: 0,
    async info() { return gate.state === null ? null : { ...gate.state } },
    async reopen() {
      if (gate.state?.submissionStatus === 'pending_review') {
        gate.state.submissionStatus = 'rejected'
        gate.reopened++
      }
    },
  }
  return gate
}

export interface WorkSetup {
  divided: boolean
  assignments?: Assignment[]
  submittedBy?: string[]
  items: string[]
  answers: AnswerRef[]
  submissionStatus: string
}

export function memoryWork(projectId: string, setup: WorkSetup) {
  const reopenedParts: string[] = []
  const work = (): StoredWork => ({
    projectId, headAuditorId: null, submissionStatus: setup.submissionStatus, submittedAt: {},
    divided: setup.divided, revision: 0, assignments: setup.assignments ?? [], submittedBy: setup.submittedBy ?? [],
  })
  return {
    reopenedParts,
    async load() { return work() },
    async items() { return setup.items.map((itemId) => ({ itemId, guidelineId: 'g', category: 'c', on: true, code: null, reference: null, text: itemId })) },
    async answers() { return setup.answers },
    async reopenParts(_projectId: string, userIds: readonly string[]) { reopenedParts.push(...userIds) },
  }
}
