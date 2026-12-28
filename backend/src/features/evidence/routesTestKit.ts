import express, { type Express } from 'express'
import { createSessions, type Sessions } from '../auth/session.js'
import type { AppliedAnswer, AuditData, FillAnswerInput, ProjectAccess, ProjectInfo } from './auditData.js'
import { createAutoAuditRouter, type AutoAuditRouterDeps } from './autoAuditRoutes.js'
import { createAppRouter, type AppRouterDeps } from './appRoutes.js'
import type { AppRepository } from './appRepository.js'
import { createMemoryAppRepository } from './memoryAppRepository.js'
import { createMemoryRepository } from './memoryRepository.js'
import type { RunQueue } from './queue.js'
import type { EvidenceRepository, ScreenshotStore } from './repository.js'
import { createEvidenceRouter, type EvidenceRouterDeps } from './routes.js'
import { createProjectLock } from './routeSupport.js'
import { createUrlGuard } from './urlGuard.js'
import type { EvidenceRun, Suggestion } from './types.js'
import type { SubmissionStatus } from '../../types/index.js'

export const SECRET = 'a-test-secret-that-is-at-least-32-chars-long'
export const P1 = 'p-1'
export const P2 = 'p-2'
/** Another project of P1's head auditor, on the same platform. Its auditor isn't on P1. */
export const P3 = 'p-3'
/** The 32-byte key the test routers encrypt test-account passwords with. */
export const TEST_SECRET_KEY = Buffer.alloc(32, 7)

export interface TestUser {
  userId: string
  role: string
}

export const USERS = {
  head: { userId: 'u-head', role: 'head_auditor' },
  auditor: { userId: 'u-aud', role: 'auditor' },
  auditorP2: { userId: 'u-aud2', role: 'auditor' },
  auditorP3: { userId: 'u-aud3', role: 'auditor' },
  headP2: { userId: 'u-head2', role: 'head_auditor' },
  admin: { userId: 'u-admin', role: 'admin' },
  stranger: { userId: 'u-stranger', role: 'auditor' },
} as const satisfies Record<string, TestUser>

const ACCESS = new Map<string, ProjectAccess>([
  [`u-head|${P1}`, 'head_auditor'],
  [`u-aud|${P1}`, 'auditor'],
  [`u-aud2|${P2}`, 'auditor'],
  [`u-head2|${P2}`, 'head_auditor'],
  [`u-head|${P3}`, 'head_auditor'],
  [`u-aud3|${P3}`, 'auditor'],
])

export interface FakeAudit extends AuditData {
  submission: Map<string, SubmissionStatus | null>
  applied: unknown[]
  projects: ProjectInfo[]
  /** The projects that were moved to "in progress". */
  activated: string[]
  /** The answers the AI filled in. */
  filled: FillAnswerInput[]
}

export function makeAudit(): FakeAudit {
  const submission = new Map<string, SubmissionStatus | null>([
    [P1, 'not_submitted'],
    [P2, 'not_submitted'],
    [P3, 'not_submitted'],
  ])
  const applied: unknown[] = []
  const activated: string[] = []
  const filled: FillAnswerInput[] = []
  const projects: ProjectInfo[] = [
    { projectId: P1, title: 'Audit one', platform: 'Example', headAuditorId: USERS.head.userId },
    { projectId: P2, title: 'Audit two', platform: 'Example', headAuditorId: USERS.headP2.userId },
    { projectId: P3, title: 'Audit three', platform: 'Example', headAuditorId: USERS.head.userId },
  ]
  return {
    submission,
    applied,
    projects,
    activated,
    filled,
    async fillAnswer(input) {
      filled.push(input)
      return true
    },
    async withdrawFill() {
      return true
    },
    async listChecklistItems() {
      return [
        { id: 'item-1', guidelineId: 'g-1', category: 'Privacy', name: 'Item 1', text: 'Is it private?', helpText: '' },
        { id: 'item-2', guidelineId: 'g-1', category: 'Privacy', name: 'Item 2', text: 'Is it safe?', helpText: '' },
      ]
    },
    async listAnswers() {
      return []
    },
    async getPlatform() {
      return 'Example'
    },
    async getProjectInfo(projectId) {
      return projects.find((p) => p.projectId === projectId) ?? null
    },
    async listSiblingProjects(headAuditorId, platform) {
      return projects.filter((p) => p.headAuditorId === headAuditorId && p.platform.toLowerCase() === platform.toLowerCase())
    },
    async getProjectAccess(projectId, userId, role) {
      // As in production: the role decides which table is asked, so a wrong role finds nothing.
      const access = ACCESS.get(`${userId}|${projectId}`)
      return access !== undefined && access === role ? access : null
    },
    async getSubmissionStatus(projectId) {
      return submission.has(projectId) ? (submission.get(projectId) ?? null) : null
    },
    async activateProject(projectId) {
      activated.push(projectId)
    },
    async applyAnswer(input): Promise<AppliedAnswer> {
      applied.push(input)
      return { itemId: input.itemId, status: input.result, findings: input.findingsIfEmpty ?? null, evidenceImages: input.addImages ?? [] }
    },
  }
}

/** The server the runs started over the routes belong to. */
export const TEST_SERVER = 'local:test-kit'

export interface World {
  app: Express
  repo: EvidenceRepository & ScreenshotStore
  appRepo: AppRepository
  audit: FakeAudit
  enqueued: string[]
  queue: RunQueue
  sessions: Sessions
  /** The runs this server is working on, for a stop. */
  working: Set<string>
  stopped: string[]
  /** The audits that were ended here, and why. */
  ended: [string, 'stopped' | 'lost'][]
  guardsMade: { count: number }
  token(user: TestUser): string
  auth(user: TestUser): { Authorization: string }
}

export interface WorldOptions {
  aiConfigured?: boolean
  requestsPerMinute?: number
  repo?: EvidenceRepository & ScreenshotStore
  appRepo?: AppRepository
  /** Defaults to TEST_SECRET_KEY; null is a server without EVIDENCE_SECRET_KEY. */
  secretKey?: Buffer | null
  /** Replaces the audit the routers read, e.g. to hold a start open. */
  audit?: FakeAudit
  deps?: Partial<EvidenceRouterDeps>
  /** Replaces settings of the app router only, e.g. the guard and browser of a sign-in window. */
  appDeps?: Partial<AppRouterDeps>
  autoDeps?: Partial<AutoAuditRouterDeps>
}

export function makeWorld(opts: WorldOptions = {}): World {
  const repo = opts.repo ?? createMemoryRepository()
  const appRepo = opts.appRepo ?? createMemoryAppRepository()
  const audit = opts.audit ?? makeAudit()
  const acquire = createProjectLock()
  const sessions = createSessions(SECRET)
  const enqueued: string[] = []
  const queue: RunQueue = { enqueue: (id) => void enqueued.push(id), idle: async () => undefined, known: () => enqueued, waitingCount: () => enqueued.length }
  const guardsMade = { count: 0 }
  const lookup = async (host: string) => [{ address: host === 'example.com' || host === 'www.example.com' ? '93.184.216.34' : '10.0.0.1' }]
  const guard = () => {
    guardsMade.count += 1
    return createUrlGuard({ lookup })
  }
  const working = new Set<string>()
  const stopped: string[] = []
  const ended: World['ended'] = []
  const secretKey = opts.secretKey === undefined ? TEST_SECRET_KEY : opts.secretKey
  const app = express()
  app.use(
    '/api',
    createEvidenceRouter({
      repo,
      screenshots: repo,
      audit,
      queue,
      server: TEST_SERVER,
      guard,
      sessions,
      aiConfigured: opts.aiConfigured ?? true,
      requestsPerMinute: opts.requestsPerMinute,
      acquire,
      appRepo,
      ...opts.deps,
    }),
    createAppRouter({
      repo,
      appRepo,
      audit,
      queue,
      server: TEST_SERVER,
      guard,
      sessions,
      acquire,
      aiConfigured: opts.aiConfigured ?? true,
      secretKey,
      requestsPerMinute: opts.requestsPerMinute,
      ...opts.appDeps,
    }),
    createAutoAuditRouter({
      repo,
      appRepo,
      audit,
      queue,
      server: TEST_SERVER,
      sessions,
      acquire,
      wholeAudit: true,
      provider: opts.aiConfigured === false ? null : 'claude',
      secretKey,
      requestsPerMinute: opts.requestsPerMinute,
      stopRun(runId) {
        if (!working.has(runId)) return false
        stopped.push(runId)
        return true
      },
      async endAudit(run, stop) {
        ended.push([run.id, stop])
        await repo.updateRun(run.id, { status: 'partial' })
      },
      ...opts.autoDeps,
    }),
  )
  const token = (user: TestUser) => sessions.sign(user)
  return { app, repo, appRepo, audit, enqueued, queue, sessions, working, stopped, ended, guardsMade, token, auth: (u) => ({ Authorization: `Bearer ${token(u)}` }) }
}

/** A finished run with one page and one suggestion carrying one quote. */
export async function seedResult(
  repo: EvidenceRepository,
  projectId: string,
  status: 'completed' | 'partial' = 'completed',
  finalUrl: string | null = null,
): Promise<{ run: EvidenceRun; suggestion: Suggestion; pageId: string; quoteId: string }> {
  const run = await repo.createRun({ projectId, startedBy: 'u-aud', scope: 'all' })
  const page = await repo.addPage(run.id, {
    url: 'https://example.com/privacy',
    finalUrl,
    httpStatus: 200,
    accessStatus: 'ok',
    accessDetail: null,
    title: 'Privacy',
    text: 'We keep data private.',
    accessibilitySnapshot: null,
    screenshotPath: `${projectId}/${run.id}/page.jpg`,
    contentHash: 'h',
  })
  const [passage] = await repo.addPassages(page.id, [{ position: 0, kind: 'text', text: 'We keep data private.' }])
  const suggestion = await repo.addSuggestion({
    runId: run.id,
    projectId,
    itemId: 'item-1',
    suggestedResult: 'yes',
    reason: 'The page says data is private.',
    confidence: 'high',
    flags: [],
    passageIdsSent: [passage.id],
    quotes: [
      {
        passageId: passage.id,
        pageId: page.id,
        quoteText: 'We keep data private.',
        verified: true,
        highlightScreenshotPath: `${projectId}/${run.id}/quote.jpg`,
      },
    ],
  })
  const done = await repo.updateRun(run.id, { status, unassessedCategories: status === 'partial' ? ['g-1__Privacy'] : [] })
  return { run: done, suggestion, pageId: page.id, quoteId: suggestion.quotes[0].id }
}
