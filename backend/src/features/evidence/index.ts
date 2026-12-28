import { Router, type RequestHandler } from 'express'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '../../config/supabaseAdmin.js'
import { sessionsFromEnv } from '../auth/session.js'
import { appUrlOf } from '../notifications/appUrl.js'
import { createBrevoMailer } from '../notifications/email.js'
import { createNotifier } from '../notifications/notifier.js'
import { createSupabaseNotificationRepository } from '../notifications/supabaseRepository.js'
import type { AiProvider } from './appBudget.js'
import type { AppRepository } from './appRepository.js'
import { createAppRouter } from './appRoutes.js'
import { createEmbedder } from '../../lib/embedder.js'
import { verifyClaim } from './claimCheck.js'
import { createAutoAuditRouter } from './autoAuditRoutes.js'
import { createAuditData, type AuditData } from './auditData.js'
import { DEFAULT_CLAUDE_MODEL, MAX_ROUTE_PARAM_LENGTH, ROUTE_ID_PATTERN } from './config.js'
import { createEvidenceNotices, type EvidenceNotices } from './evidenceNotices.js'
import { createItemKindRouter } from './itemKindRoutes.js'
import { createItemPlaces, withPlaces } from './itemPlace.js'
import { createMemoryItemPlaces, createSupabaseItemPlaces, type ItemPlaceRepository } from './itemPlaceRepository.js'
import { sortAfterSaving } from './itemPlaceTrigger.js'
import { createRunQueue, type RunQueue } from './queue.js'
import { createRunKeeper, serverName } from './runResume.js'
import { createRepoRouter } from './repoRoutes.js'
import type { RepoRepository } from './repoRepository.js'
import type { EvidenceRepository, ScreenshotStore } from './repository.js'
import { createProjectLock } from './routeSupport.js'
import { createEvidenceRouter } from './routes.js'
import { abandonRun, endAuditNow, runEvidenceJob, stopRun, type RunnerDeps } from './runner.js'
import type { RunStartDeps } from './runStart.js'
import { parseSecretKey } from './secrets.js'
import { createSupabaseAppRepository } from './supabaseAppRepository.js'
import { createSupabaseRepoRepository } from './supabaseRepoRepository.js'
import { createSupabaseRepository, createSupabaseScreenshotStore } from './supabaseRepository.js'
import type { EvidenceRun } from './types.js'
import { createUrlGuard } from './urlGuard.js'

export interface EvidenceModule {
  routers: Router[]
  /** Mounted before the routes that save checklist items: sorts what was saved, in the background, by where it can be checked. */
  sortSavedItems: RequestHandler
  /** From now on this server keeps its runs alive, and takes up again those it was working on before it restarted. */
  start(): Promise<void>
  stop(): void
  /** Best effort: logs instead of throwing. */
  removeProjectScreenshots(projectId: string): Promise<void>
}

export interface EvidenceModuleOptions {
  /** For tests. Defaults to the service-role client. */
  admin?: () => SupabaseClient | null
  repo?: EvidenceRepository
  screenshots?: ScreenshotStore
  audit?: AuditData
  appRepo?: AppRepository
  repoRepo?: RepoRepository
  itemPlaces?: ItemPlaceRepository
  requestsPerMinute?: number
  /** For tests. Defaults to runEvidenceJob. */
  runJob?: (runId: string, deps: RunnerDeps) => Promise<void>
}

type Env = Record<string, string | undefined>

export const NOT_CONFIGURED_MESSAGE =
  "AI evidence assessment isn't configured: set JWT_SECRET (at least 32 characters) and SUPABASE_SERVICE_ROLE_KEY"

/**
 * The evidence model. EVIDENCE_GROQ_MODEL overrides it; GROQ_MODEL is left to the app's other AI
 * features, whose model may not support reasoning_effort or JSON mode.
 */
export const DEFAULT_EVIDENCE_MODEL = 'openai/gpt-oss-120b'

export interface AiChoice {
  provider: AiProvider | null
  apiKey: string
  model: string
}

/** The audit's AI: Claude when its key is set, Groq otherwise, and nothing when neither key is set. */
export function pickAi(env: Record<string, string | undefined>): AiChoice {
  const claudeKey = env.CLAUDE_API_KEY?.trim() ?? ''
  if (claudeKey !== '') return { provider: 'claude', apiKey: claudeKey, model: env.EVIDENCE_CLAUDE_MODEL || DEFAULT_CLAUDE_MODEL }
  const groqKey = env.GROQ_API_KEY ?? ''
  return { provider: groqKey === '' ? null : 'groq', apiKey: groqKey, model: env.EVIDENCE_GROQ_MODEL || DEFAULT_EVIDENCE_MODEL }
}

const SECRET_KEY_MISSING = '[evidence] EVIDENCE_SECRET_KEY is not set: test accounts and app runs are unavailable.'

/** Every path of this module, so that an unconfigured server answers 503 on these and no others. */
const EVIDENCE_PATHS = [
  '/projects/:id/evidence-sources',
  '/projects/:id/evidence-permission',
  '/projects/:id/evidence-runs',
  '/projects/:id/evidence-runs/latest',
  '/projects/:id/evidence-runs/:runId/reassess',
  '/projects/:id/ai-suggestions',
  '/suggestions/:id/decision',
  '/evidence/screenshots/page/:id',
  '/evidence/screenshots/quote/:id',
  '/projects/:id/app-setup',
  '/projects/:id/app-source',
  '/projects/:id/test-accounts',
  '/projects/:id/test-accounts/:accountId',
  '/projects/:id/test-accounts/:accountId/sign-in',
  '/projects/:id/test-accounts/:accountId/check',
  '/projects/:id/sign-in-windows/:windowId',
  '/projects/:id/sign-in-windows/:windowId/picture',
  '/projects/:id/sign-in-windows/:windowId/click',
  '/projects/:id/sign-in-windows/:windowId/keys',
  '/projects/:id/sign-in-windows/:windowId/drag',
  '/projects/:id/sign-in-windows/:windowId/done',
  '/projects/:id/app-runs',
  '/projects/:id/item-places',
  '/projects/:id/evidence-runs/:runId/app-changes',
  '/suggestions/:id/steps',
  '/projects/:id/audits',
  '/projects/:id/audits/:runId/stop',
  '/projects/:id/audit-offer',
  '/evidence/audit-offer',
  '/projects/:id/repo-source',
  '/projects/:id/repo-runs',
  '/suggestions/:id/code',
  '/projects/:id/item-kinds',
]

function unconfiguredRouter(): Router {
  const router = Router()
  const answer: RequestHandler = (_req, res) => {
    res.status(503).json({ error: NOT_CONFIGURED_MESSAGE })
  }
  router.all(EVIDENCE_PATHS, answer)
  return router
}

function allowedPrivateHosts(env: Env): string[] {
  return (env.EVIDENCE_ALLOWED_PRIVATE_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter((h) => h !== '')
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : 'unknown error'
}

/** Notices under the website's bell and by email, about what the evidence feature needs from people. */
function noticesFor(env: Env, client: SupabaseClient, deps: { audit: AuditData; appRepo: AppRepository }): EvidenceNotices {
  const people = createSupabaseNotificationRepository(client)
  return createEvidenceNotices({ ...deps, people, notifier: createNotifier({ repo: people, mailer: createBrevoMailer(env), appUrl: appUrlOf(env) }) })
}

const disabled = (): EvidenceModule => ({
  routers: [unconfiguredRouter()],
  sortSavedItems: (_req, _res, next) => next(),
  start: async () => undefined,
  stop: () => undefined,
  removeProjectScreenshots: async () => undefined,
})

/**
 * Builds the evidence feature: the evidence, app, audit, repo and item kinds routers, the job queue and the start-up step.
 * Importing this file opens no connection and starts no browser; that happens when a job runs.
 * The routes accept the app login token (`POST /api/auth/login`), checked with JWT_SECRET. Without a
 * JWT_SECRET of at least 32 characters, or without the service key, the feature is off (its routes
 * answer 503) and the rest of the app is untouched: this never throws for a missing or short secret.
 * An EVIDENCE_SECRET_KEY that is set but not 32 bytes of base64 throws. Without EVIDENCE_SECRET_KEY
 * the rest works, but not test accounts or app runs.
 */
export function createEvidenceModule(env: Env, options: EvidenceModuleOptions = {}): EvidenceModule {
  const sessions = sessionsFromEnv(env)
  const secretKey = parseSecretKey(env.EVIDENCE_SECRET_KEY)
  const admin = sessions && env.SUPABASE_SERVICE_ROLE_KEY ? (options.admin ?? getSupabaseAdmin)() : null
  if (!sessions || !env.SUPABASE_SERVICE_ROLE_KEY || (!admin && !(options.repo && options.screenshots && options.audit))) {
    console.error(`[evidence] ${NOT_CONFIGURED_MESSAGE}. The evidence routes answer 503 until then.`)
    return disabled()
  }

  const repo = options.repo ?? createSupabaseRepository(admin as SupabaseClient)
  const screenshots = options.screenshots ?? createSupabaseScreenshotStore(admin as SupabaseClient)
  const itemPlaces = options.itemPlaces ?? (admin === null ? createMemoryItemPlaces() : createSupabaseItemPlaces(admin))
  const audit = withPlaces(options.audit ?? createAuditData({ client: () => admin }), itemPlaces)
  const appRepo = options.appRepo ?? createSupabaseAppRepository(admin as SupabaseClient)
  const repoRepo = options.repoRepo ?? createSupabaseRepoRepository(admin as SupabaseClient)
  const hosts = allowedPrivateHosts(env)
  const guard = () => createUrlGuard({ allowedPrivateHosts: hosts })
  const { provider, apiKey, model } = pickAi(env)

  if (provider === null) console.error('[evidence] Neither CLAUDE_API_KEY nor GROQ_API_KEY is set: suggestions can be read but runs cannot start.')
  else console.info(`[evidence] AI: ${provider} (${model})`)
  if (!secretKey) console.error(SECRET_KEY_MISSING)

  const embedder = createEmbedder(env)
  const notices = admin === null ? undefined : noticesFor(env, admin, { audit, appRepo })
  const server = serverName(env)
  const queue: RunQueue = createRunQueue((runId) => (options.runJob ?? runEvidenceJob)(runId, jobDeps()))
  /** What the work on a run needs. The guard is a new one each time. */
  const jobDeps = (): RunnerDeps => ({
    repo,
    screenshots,
    audit,
    guard: guard(),
    apiKey,
    model,
    app: { appRepo, secretKey, notices, verifyClaim: env.EVIDENCE_VERIFY_CLAIMS === 'off' ? null : verifyClaim },
    code: { repoRepo },
    embedder,
    queue,
    server,
  })
  const endAudit = (run: EvidenceRun, stop: 'stopped' | 'lost'): Promise<void> => endAuditNow(run, jobDeps(), stop)
  const endLostAudit: RunStartDeps['endLostAudit'] = (run) => endAudit(run, 'lost')
  const keeper = createRunKeeper({ repo, queue, server, onStopRequested: stopRun, onLost: abandonRun })
  // One lock for both routers: a page run and an app run of a project never start at the same time.
  const acquire = createProjectLock()
  const aiConfigured = provider !== null
  const hasClaude = provider === 'claude'
  const requestsPerMinute = options.requestsPerMinute

  return {
    sortSavedItems: sortAfterSaving(itemPlaces, createItemPlaces({ repo: itemPlaces, apiKey, model })),
    routers: [
      createEvidenceRouter({
        repo,
        screenshots,
        audit,
        queue,
        server,
        endLostAudit,
        guard,
        sessions,
        aiConfigured,
        hasClaude,
        acquire,
        appRepo,
        repoRepo,
        requestsPerMinute,
      }),
      createAppRouter({ repo, appRepo, audit, queue, server, endLostAudit, guard, sessions, acquire, aiConfigured, hasClaude, secretKey, requestsPerMinute, notices }),
      createAutoAuditRouter({ wholeAudit: env.EVIDENCE_WHOLE_AUDIT === 'on', repo, appRepo, audit, queue, server, endLostAudit, endAudit, stopRun, sessions, acquire, provider, secretKey, requestsPerMinute }),
      createRepoRouter({ repo, repoRepo, audit, queue, server, endLostAudit, sessions, acquire, aiConfigured, requestsPerMinute }),
      createItemKindRouter({ audit, sessions, aiConfigured, apiKey, model, requestsPerMinute }),
    ],
    async start() {
      keeper.start()
    },
    stop: () => keeper.stop(),
    async removeProjectScreenshots(projectId) {
      if (projectId.length > MAX_ROUTE_PARAM_LENGTH || !ROUTE_ID_PATTERN.test(projectId)) {
        console.error('[evidence] Not removing screenshots: the project id has an unexpected shape.')
        return
      }
      try {
        await screenshots.removeProject(projectId)
      } catch (err) {
        console.error(`[evidence] Could not remove the screenshots of project ${projectId}:`, reasonOf(err))
      }
    },
  }
}
