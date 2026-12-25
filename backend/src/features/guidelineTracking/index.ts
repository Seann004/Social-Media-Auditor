import { Router } from 'express'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createUrlGuard } from '../evidence/urlGuard.js'
import { createBrevoMailer } from '../notifications/email.js'
import { createNotifier } from '../notifications/notifier.js'
import { createNotificationRouter } from '../notifications/routes.js'
import { createSupabaseNotificationRepository } from '../notifications/supabaseRepository.js'
import { createArchive, withArchive } from './archive.js'
import { createAskGroq } from './askGroq.js'
import { createFollowUp } from './followUp.js'
import { createNewsSearch } from './newsSearch.js'
import { createNewsWatch } from './newsWatch.js'
import { createReview } from './review.js'
import { createTrackingRouter } from './routes.js'
import { createScheduler, DEFAULT_TICK_MS } from './scheduler.js'
import { createSupabaseDocumentStore, createSupabaseTrackingRepository } from './supabaseRepository.js'
import { createSupabaseReviewRepository } from './supabaseReview.js'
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

/** Where the app is, for the links in the emails. */
const appUrlOf = (env: Env): string => env.APP_URL || env.ALLOWED_ORIGINS?.split(',')[0].trim() || 'http://localhost:5173'

function createReader(env: Env): WebReader {
  const allowedPrivateHosts = (env.EVIDENCE_ALLOWED_PRIVATE_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean)
  const guard = () => createUrlGuard({ allowedPrivateHosts })
  const web = createWebReader({ guard })
  if (env.GUIDELINE_ARCHIVE === 'off') return web
  return withArchive(web, createArchive({ guard, ...(env.GUIDELINE_ARCHIVE_URL ? { origin: env.GUIDELINE_ARCHIVE_URL } : {}) }))
}

/**
 * Guideline tracking: watches where a guideline is published, keeps every version of it, compares them, and passes on
 * what changed: to the checklist as suggestions, and to people as notices.
 * Importing this file opens no connection and starts no browser. GUIDELINE_TRACKING_SCHEDULE=off leaves out
 * the scheduled checks; checks by hand still work.
 */
/** `library` lets admins make a new guideline from a website. Without it, only existing guidelines are tracked. */
export function createGuidelineTracking(env: Env, db: SupabaseClient, library?: GuidelineLibrary): GuidelineTracking {
  const repo = createSupabaseTrackingRepository(db)
  const people = createSupabaseNotificationRepository(db)
  const notifier = createNotifier({ repo: people, mailer: createBrevoMailer(env), appUrl: appUrlOf(env) })
  const tracker: Tracker = createTracker({
    repo,
    files: createSupabaseDocumentStore(db),
    web: createReader(env),
    library,
    // In the background: both look after their own failures.
    events: { newVersion: (version) => void followUp.newVersion(version), trouble: (trouble) => void followUp.trouble(trouble), possibleVersion: (possible) => void followUp.possibleVersion(possible) },
  })
  const review = createReview({ repo: createSupabaseReviewRepository(db), compare: tracker.compare, ask: createAskGroq(env) })
  const followUp = createFollowUp({ repo, review, people, notifier })
  const newsWatch = createNewsWatch({ repo, people, notifier, search: createNewsSearch(env) })
  const scheduler = createScheduler({
    async runDue() {
      const scheduled = env.GUIDELINE_TRACKING_SCHEDULE !== 'off'
      const checked = scheduled ? await tracker.runDue() : 0
      // Also without scheduled checks: an upload or a check by hand can be cut off too.
      await followUp.catchUp()
      if (scheduled) await newsWatch.runDue()
      return checked
    },
  }, tickOf(env))
  const router = Router()
  router.use(createNotificationRouter(people), createTrackingRouter(tracker, review))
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
