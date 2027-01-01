import express, { Router, type Response } from 'express'
import { z } from 'zod'
import { requireSession, type Sessions } from '../auth/session.js'
import type { AppRepository } from './appRepository.js'
import type { AuditData } from './auditData.js'
import {
  API_REQUESTS_PER_MINUTE,
  MAX_BODY_SIZE,
  MAX_DECISION_FINDINGS_CHARS,
  MAX_DECISION_NOTES_CHARS,
  MAX_OVERRIDE_REASON_CHARS,
  MAX_PERMISSION_NOTE_CHARS,
  MAX_START_URLS,
  MAX_URL_LENGTH,
  VIEWING_LINK_SECONDS,
} from './config.js'
import { DecisionError, recordDecision } from './decisions.js'
import { WorkError } from '../assignments/repository.js'
import { maySeeDecision, ownPartFor, ownSuggestions, runForPart } from './ownPart.js'
import type { RunQueue } from './queue.js'
import type { RepoRepository } from './repoRepository.js'
import { repoSuggestionInfo, type RepoSuggestionInfo } from './repoSuggestionInfo.js'
import type { EvidenceRepository, ScreenshotStore } from './repository.js'
import { ONLY_AUDITOR_RUNS, RUN, SET_UP, VIEW, createProjectLock, jsonErrorHandler, projectGate, route, sessionOf, userLimiter, validParams } from './routeSupport.js'
import { startReassess, startRun, sweepStaleRuns, type RunStartDeps, type StartOutcome } from './runStart.js'
import type { CapturedPage, EvidenceRun, PageSummary, Suggestion } from './types.js'
import type { UrlGuard } from './urlGuard.js'
import { filledItemIdsOf, latestDecisionViews, toDecisionView, toPageView, toRunView, toSuggestionView } from './views.js'

export interface EvidenceRouterDeps {
  repo: EvidenceRepository
  screenshots: ScreenshotStore
  audit: AuditData
  queue: RunQueue
  /** This server, by `serverName`: the runs it starts are its own. */
  server: string
  /** Ends an audit whose server is gone, with the answers it has. */
  endLostAudit?: RunStartDeps['endLostAudit']
  /** A new guard each time: a guard caches DNS answers for as long as it lives. */
  guard: () => UrlGuard
  sessions: Sessions
  /** False when neither CLAUDE_API_KEY nor GROQ_API_KEY is set: runs cannot start, everything else works. */
  aiConfigured: boolean
  /** Whether that AI is Claude (RunStartDeps). */
  hasClaude?: boolean
  /** One lock per process, shared with the app router so that a page run and an app run never start together. Defaults to a lock of its own. */
  acquire?: (projectId: string) => (() => void) | null
  /** For the re-assess of an app run. Without it, an app run's unfinished cannot be re-assessed. */
  appRepo?: AppRepository
  /** For the re-assess of a repo run. Without it, a repo run's unfinished cannot be re-assessed. */
  repoRepo?: RepoRepository
  requestsPerMinute?: number
}


const NOT_CONFIGURED = 'AI assessment is not configured on this server: set CLAUDE_API_KEY or GROQ_API_KEY.'

const sourcesBody = z.object({
  startUrls: z.array(z.string().trim().min(1).max(MAX_URL_LENGTH)).min(1).max(MAX_START_URLS),
})
const permissionBody = z.object({
  granted: z.boolean(),
  note: z.string().trim().max(MAX_PERMISSION_NOTE_CHARS).optional(),
})
const reassessBody = z.object({ scope: z.enum(['all', 'unfinished']).default('unfinished') })
const decisionBody = z.object({
  decision: z.enum(['accepted', 'overridden']),
  origin: z.enum(['card', 'answer_button']),
  finalResult: z.enum(['compliant', 'non_compliant', 'partially', 'not_applicable']).optional(),
  overrideReason: z.string().max(MAX_OVERRIDE_REASON_CHARS).optional(),
  findings: z.string().max(MAX_DECISION_FINDINGS_CHARS).optional(),
  notes: z.string().max(MAX_DECISION_NOTES_CHARS).optional(),
})

const invalid = (res: Response): void => {
  res.status(400).json({ error: 'Invalid request' })
}
const notFound = (res: Response): void => {
  res.status(404).json({ error: 'Not found' })
}

export function createEvidenceRouter(deps: EvidenceRouterDeps): Router {
  const router = Router()
  const { repo, audit } = deps
  const common = [requireSession(deps.sessions), userLimiter(deps.requestsPerMinute ?? API_REQUESTS_PER_MINUTE), validParams]
  const json = express.json({ limit: MAX_BODY_SIZE })
  const acquire = deps.acquire ?? createProjectLock()
  const runDeps: RunStartDeps = {
    repo,
    audit,
    queue: deps.queue,
    acquire,
    server: deps.server,
    endLostAudit: deps.endLostAudit,
    hasClaude: deps.hasClaude,
    ...(deps.appRepo ? { appRepo: deps.appRepo } : {}),
    ...(deps.repoRepo ? { repoRepo: deps.repoRepo } : {}),
  }
  const { authorise, onProject } = projectGate(audit)

  /** A failing code store must not break the listing: repo suggestions then show no commit and no code. */
  const repoInfoOrNone = async (runId: string, found: Suggestion[]): Promise<Map<string, RepoSuggestionInfo>> => {
    try {
      return await repoSuggestionInfo(repo, deps.repoRepo, found)
    } catch (err) {
      console.error(`[evidence] run ${runId}: could not read the code behind repo suggestions`, err instanceof Error ? err.message : err)
      return new Map()
    }
  }

  /** The last results, and over them what an audit that is still going on has answered so far. */
  /** The pages that are the app's own screens. The answers are worth showing without it, so a failed read only leaves the labels off. */
  const screensOrNull = async (found: Suggestion[], pageIds: string[]): Promise<Set<string> | null> => {
    if (!deps.appRepo || !found.some((s) => s.source === 'app')) return null
    try {
      return new Set(await deps.appRepo.screenPageIds(pageIds))
    } catch (err) {
      console.error('[evidence] Could not read which pages are screens of the app:', err instanceof Error ? err.message : err)
      return null
    }
  }

  const currentSuggestions = async (projectId: string): Promise<{ run: EvidenceRun | null; found: Suggestion[] }> => {
    const [last, active] = [await repo.latestResultRun(projectId), await repo.activeRun(projectId)]
    const found = last ? await repo.listSuggestions(last.id) : []
    const fresh = active?.kind === 'audit' ? await repo.listSuggestions(active.id) : []
    if (fresh.length === 0) return { run: last, found }
    const isAnswered = new Set(fresh.map((s) => s.itemId))
    return { run: last ?? active, found: [...found.filter((s) => !isAnswered.has(s.itemId)), ...fresh] }
  }

  const answerStart = (res: Response, outcome: StartOutcome): void => {
    if (outcome.ok) res.status(202).json({ run: toRunView(outcome.run) })
    else res.status(outcome.status).json({ error: outcome.error })
  }

  router.get(
    '/projects/:id/evidence-sources',
    ...common,
    onProject(VIEW),
    route(async (req, res) => {
      const [source, permission] = await Promise.all([repo.getSource(req.params.id), repo.getPermission(req.params.id)])
      res.json({ source, permission })
    }),
  )

  router.post(
    '/projects/:id/evidence-sources',
    ...common,
    json,
    onProject(RUN, ONLY_AUDITOR_RUNS),
    route(async (req, res) => {
      const body = sourcesBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      const refusals = await Promise.all(
        body.data.startUrls.map(async (url, i) => {
          const verdict = await deps.guard().check(url)
          // One message for every refusal: the reason would tell whether an internal name exists.
          return verdict.allowed ? null : `Address ${i + 1} was refused: use a public http or https address.`
        }),
      )
      const first = refusals.find((r) => r !== null)
      if (first) {
        res.status(400).json({ error: first })
        return
      }
      const source = await repo.saveSource(req.params.id, body.data.startUrls, sessionOf(res).userId)
      res.json({ source })
    }),
  )

  router.put(
    '/projects/:id/evidence-permission',
    ...common,
    json,
    onProject(SET_UP),
    route(async (req, res) => {
      const body = permissionBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      const { granted, note } = body.data
      const permission = await repo.setPermission(req.params.id, granted, note ? note : null, sessionOf(res).userId)
      res.json({ permission })
    }),
  )

  router.post(
    '/projects/:id/evidence-runs',
    ...common,
    onProject(RUN, ONLY_AUDITOR_RUNS),
    route(async (req, res) => {
      if (!deps.aiConfigured) {
        res.status(503).json({ error: NOT_CONFIGURED })
        return
      }
      answerStart(res, await startRun(runDeps, req.params.id, sessionOf(res).userId))
    }),
  )

  router.post(
    '/projects/:id/evidence-runs/:runId/reassess',
    ...common,
    json,
    onProject(RUN, ONLY_AUDITOR_RUNS),
    route(async (req, res) => {
      if (!deps.aiConfigured) {
        res.status(503).json({ error: NOT_CONFIGURED })
        return
      }
      const body = reassessBody.safeParse(req.body ?? {})
      if (!body.success) return invalid(res)
      answerStart(res, await startReassess(runDeps, req.params.id, sessionOf(res).userId, req.params.runId, body.data.scope))
    }),
  )

  router.get(
    '/projects/:id/evidence-runs/latest',
    ...common,
    onProject(VIEW),
    route(async (req, res) => {
      // A lost run is failed here too, so the page that polls can offer a new run.
      await sweepStaleRuns(runDeps, req.params.id)
      const [run, part] = await Promise.all([repo.latestRun(req.params.id), ownPartFor(audit, req.params.id, sessionOf(res).userId)])
      // An audit's pages are the hundreds of screens its visits saw, and nothing lists them.
      const pages = run && run.kind !== 'audit' ? await repo.listPageSummaries(run.capturedInRunId) : []
      res.json({ run: run ? toRunView(runForPart(part, run)) : null, pages: pages.map(toPageView) })
    }),
  )

  router.get(
    '/projects/:id/ai-suggestions',
    ...common,
    onProject(VIEW),
    route(async (req, res) => {
      const { userId } = sessionOf(res)
      const [part, current] = await Promise.all([ownPartFor(audit, req.params.id, userId), currentSuggestions(req.params.id)])
      const { run } = current
      const found = ownSuggestions(part, current.found)
      if (!run) {
        res.json({ run: null, suggestions: [], decisions: [] })
        return
      }
      // By the ids the quotes name: a copy carried from another capture keeps its page link.
      const pageIds = [...new Set(found.flatMap((s) => s.quotes.map((q) => q.pageId)).filter((id): id is string => id !== null))]
      const summaries = pageIds.length > 0 ? await repo.getPageSummaries(pageIds) : []
      const pages = new Map<string, PageSummary>(summaries.map((p) => [p.id, p]))
      const [decisions, repoInfo, filledItemIds, screens] = await Promise.all([
        latestDecisionViews(repo, req.params.id, found, (d) => maySeeDecision(part, userId, d)),
        repoInfoOrNone(run.id, found),
        filledItemIdsOf(repo, req.params.id),
        screensOrNull(found, pageIds),
      ])
      const filled = filledItemIds.filter((id) => part.seesWhole || part.itemIds === null || part.itemIds.has(id))
      res.json({ run: toRunView(runForPart(part, run)), suggestions: found.map((s) => toSuggestionView(s, pages, repoInfo.get(s.id), screens)), decisions, filledItemIds: filled })
    }),
  )

  router.post(
    '/suggestions/:id/decision',
    ...common,
    json,
    route(async (req, res) => {
      const suggestion = await repo.getSuggestion(req.params.id)
      if (!suggestion) return notFound(res)
      if (!(await authorise(res, suggestion.projectId, RUN))) return
      const body = decisionBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      await decide(res, suggestion, body.data)
    }),
  )

  async function decide(res: Response, suggestion: Suggestion, body: z.infer<typeof decisionBody>): Promise<void> {
    try {
      const done = await recordDecision(
        { ...body, suggestionId: suggestion.id, userId: sessionOf(res).userId },
        { repo, audit, screenshots: deps.screenshots },
      )
      res.json({ decision: toDecisionView(done.decision, suggestion.suggestedResult), answer: done.answer })
    } catch (err) {
      if (!(err instanceof DecisionError || err instanceof WorkError)) throw err
      res.status(err.status).json({ error: err.message })
    }
  }

  /** The project a captured page belongs to: the run that captured it. Null when either is gone. */
  async function projectOfPage(page: CapturedPage): Promise<string | null> {
    const run = await repo.getRun(page.runId)
    return run ? run.projectId : null
  }

  async function signFor(res: Response, projectId: string | null, path: string | null): Promise<void> {
    if (projectId === null) return notFound(res)
    if (!(await authorise(res, projectId, VIEW))) return
    if (path === null) return notFound(res)
    res.json({ url: await deps.screenshots.signedUrl(path, VIEWING_LINK_SECONDS) })
  }

  router.get(
    '/evidence/screenshots/page/:id',
    ...common,
    route(async (req, res) => {
      const page = await repo.getPage(req.params.id)
      if (!page) return notFound(res)
      await signFor(res, await projectOfPage(page), page.screenshotPath)
    }),
  )

  router.get(
    '/evidence/screenshots/quote/:id',
    ...common,
    route(async (req, res) => {
      const quote = await repo.getQuote(req.params.id)
      if (!quote) return notFound(res)
      const page = quote.pageId ? await repo.getPage(quote.pageId) : null
      if (!page) return notFound(res)
      await signFor(res, await projectOfPage(page), quote.highlightScreenshotPath ?? page.screenshotPath)
    }),
  )

  router.use(jsonErrorHandler)
  return router
}
