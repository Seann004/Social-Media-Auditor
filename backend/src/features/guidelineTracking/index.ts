import { Router } from 'express'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createUrlGuard } from '../evidence/urlGuard.js'
import { appUrlOf } from '../notifications/appUrl.js'
import { createBrevoMailer } from '../notifications/email.js'
import { createNotifier } from '../notifications/notifier.js'
import { createNotificationRouter } from '../notifications/routes.js'
import { createSupabaseNotificationRepository } from '../notifications/supabaseRepository.js'
import { runCreate } from '../checklistUpdate/create.js'
import { createUpdateJobs, type UpdateJobs } from '../checklistUpdate/jobs.js'
import { runUpdate } from '../checklistUpdate/run.js'
import { createSupabaseUpdateRepository } from '../checklistUpdate/supabaseRepository.js'
import { createArchive, withArchive } from './archive.js'
import { createChecklistVersions } from './checklistVersions.js'
import { createFollowUp } from './followUp.js'
import { createGuidelineLink } from './linkGuideline.js'
import { createLinkRouter } from './linkRoutes.js'
import { createNewsSearch } from './newsSearch.js'
import { createNewsWatch } from './newsWatch.js'
import { createTrackingRouter } from './routes.js'
import { createScheduler, DEFAULT_TICK_MS } from './scheduler.js'
import { createSupabaseChecklistVersions } from './supabaseChecklistVersions.js'
import { createSupabaseLinkRepository } from './supabaseLink.js'
import { createSupabaseDocumentStore, createSupabaseTrackingRepository } from './supabaseRepository.js'
import { createTracker, type GuidelineLibrary, type Tracker } from './tracker.js'
import { createWebReader, type WebReader } from './webDocument.js'

export interface GuidelineTracking {
  router: Router
  /** Starts the scheduled checks. */
  start(): void
  /** Removes what is kept for a deleted guideline. Best effort: logs instead of throwing. */
  forget(guidelineId: string): Promise<void>
}

type Env = Record<string, string | undefined>

function tickOf(env: Env): number {
  const minutes = Number(env.GUIDELINE_TRACKING_INTERVAL_MINUTES)
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : DEFAULT_TICK_MS
}

function createReader(env: Env): WebReader {
  const allowedPrivateHosts = (env.EVIDENCE_ALLOWED_PRIVATE_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean)
  const guard = () => createUrlGuard({ allowedPrivateHosts })
  const web = createWebReader({ guard })
  if (env.GUIDELINE_ARCHIVE === 'off') return web
  return withArchive(web, createArchive({ guard, ...(env.GUIDELINE_ARCHIVE_URL ? { origin: env.GUIDELINE_ARCHIVE_URL } : {}) }))
}

/**
 * Guideline tracking: watches where a guideline is published, keeps every version of it, compares them, and tells
 * people what changed.
 * Importing this file opens no connection and starts no browser. GUIDELINE_TRACKING_SCHEDULE=off leaves out
 * the scheduled checks; checks by hand still work.
 */
/** `library` lets admins make a new guideline from a website. Without it, only existing guidelines are tracked. */
export function createGuidelineTracking(env: Env, db: SupabaseClient, library?: GuidelineLibrary): GuidelineTracking {
  const repo = createSupabaseTrackingRepository(db)
  const people = createSupabaseNotificationRepository(db)
  const notifier = createNotifier({ repo: people, mailer: createBrevoMailer(env), appUrl: appUrlOf(env) })
  const files = createSupabaseDocumentStore(db)
  const tracker: Tracker = createTracker({
    repo,
    files,
    web: createReader(env),
    library,
    pdfGuard: { assertPdfFree: (versionId) => updates.assertPdfFree(versionId) },
    // In the background: both look after their own failures.
    events: { newVersion: (version) => void followUp.newVersion(version), trouble: (trouble) => void followUp.trouble(trouble), foundPdfs: (news) => void followUp.foundPdfs(news) },
  })
  // Admin edits collect in a draft; the library changes only when a version is saved.
  const versions = createChecklistVersions({ repo: createSupabaseChecklistVersions(db), tracking: repo, guard: { assertEditable: (guidelineId, what) => updates.assertEditable(guidelineId, what) } })
  const updates: UpdateJobs = createUpdateJobs({
    repo: createSupabaseUpdateRepository(db),
    versions,
    listPdfs: repo.listVersions,
    textOf: tracker.textOf,
    apiKey: () => env.CLAUDE_API_KEY?.trim() ?? '',
    update: runUpdate,
    create: runCreate,
  })
  const followUp = createFollowUp({ repo, people, notifier })
  const newsWatch = createNewsWatch({ repo, people, notifier, search: createNewsSearch(env), textOf: (version) => tracker.textOf(version.guidelineId, version.id) })
  const scheduler = createScheduler({
    async runDue() {
      const scheduled = env.GUIDELINE_TRACKING_SCHEDULE !== 'off'
      const checked = scheduled ? await tracker.runDue() : 0
      // Also without scheduled checks: an upload or a check by hand can be cut off too.
      await followUp.catchUp()
      await updates.stopLost()
      if (scheduled) await newsWatch.runDue()
      return checked
    },
  }, tickOf(env))
  const router = Router()
  const link = createGuidelineLink({ repo, files, links: createSupabaseLinkRepository(db) })
  router.use(createNotificationRouter(people), createTrackingRouter(tracker, versions, updates), createLinkRouter(link))
  return {
    router,
    start: () => scheduler.start(),
    async forget(guidelineId) {
      try {
        await tracker.forget(guidelineId)
      } catch (err) {
        console.error(`[guideline-tracking] Could not remove the versions of guideline ${guidelineId}:`, err instanceof Error ? err.message : err)
      }
    },
  }
}
