/**
 * The HTTP API of app evidence: the app's address, its test accounts, starting an app run, and reading
 * the recorded steps and changed settings. A password is write-only: it is encrypted before it is
 * stored and no answer, log line or error ever carries it or its ciphertext.
 */
import { randomUUID } from 'node:crypto'
import express, { Router, type RequestHandler, type Response } from 'express'
import type { Browser } from 'playwright'
import { z } from 'zod'
import { requireSession, type Sessions } from '../auth/session.js'
import { checkLoginDomains, isPublicSuffix } from './appLoginDomains.js'
import { TestAccountLabelTakenError, type AppRepository } from './appRepository.js'
import { LIVE_KEYS, liveClick, liveDrag, liveKeys } from './appLiveInput.js'
import { startAppRun } from './appRunStart.js'
import { createSignInStore } from './appSignIn.js'
import { hasSignInWindow, openSignInWindow, SignInWindowBusyError, signInWindowOf, type SignInWindow } from './appSignInLive.js'
import { getBrowser } from './browser.js'
import type { AgeGroup, TestAccount, TestAccountPatch } from './appTypes.js'
import { toAppChangeView, toAppSourceView, toAppStepView, toTestAccountView } from './appViews.js'
import type { AuditData, ProjectAccess } from './auditData.js'
import {
  API_REQUESTS_PER_MINUTE,
  APP_MAX_HANDLES,
  APP_MAX_TEST_ACCOUNTS,
  LIVE_DRAG_MAX_MS,
  LIVE_DRAG_MAX_POINTS,
  LIVE_REQUESTS_PER_MINUTE,
  LIVE_TEXT_MAX,
  MAX_BODY_SIZE,
  MAX_ROUTE_PARAM_LENGTH,
  MAX_URL_LENGTH,
  ROUTE_ID_PATTERN,
} from './config.js'
import type { RunQueue } from './queue.js'
import type { EvidenceRepository } from './repository.js'
import { createProjectQueue, jsonErrorHandler, projectGate, route, sessionOf, userLimiter, validParams } from './routeSupport.js'
import { sweepStaleRuns, type RunStartDeps, type StartOutcome } from './runStart.js'
import { encryptSecret, secretAad } from './secrets.js'
import { liveRunOf, liveState, noteInput, noteWatched, type LiveRun } from './liveRun.js'
import type { PageSummary } from './types.js'
import type { UrlGuard } from './urlGuard.js'
import { toRunView } from './views.js'

export interface AppRouterDeps {
  repo: EvidenceRepository
  appRepo: AppRepository
  audit: AuditData
  queue: RunQueue
  /** A new guard each time: a guard caches DNS answers for as long as it lives. */
  guard: () => UrlGuard
  sessions: Sessions
  /** The project lock shared with the evidence router. */
  acquire: (projectId: string) => (() => void) | null
  /** False when neither CLAUDE_API_KEY nor GROQ_API_KEY is set: app runs cannot start. */
  aiConfigured: boolean
  /** Null when EVIDENCE_SECRET_KEY is not set: no password can be saved and app runs cannot start. Removing an account still works. */
  secretKey: Buffer | null
  requestsPerMinute?: number
  /** The browser a sign-in window opens in. Default: the server's shared browser, the one runs use. */
  signInBrowser?: () => Promise<Browser>
}

export const APP_NOT_CONFIGURED = "Checking inside the app isn't configured: set EVIDENCE_SECRET_KEY (32 random bytes, base64)."

const AI_NOT_CONFIGURED = 'AI assessment is not configured on this server: set CLAUDE_API_KEY or GROQ_API_KEY.'
const PUBLIC_APP_ADDRESS = 'Use a public http or https address for the app.'
const SHARED_APP_ADDRESS = "Use the app's own address, not a shared ending such as github.io or co.uk."
const APP_ADDRESS_USERINFO = 'Leave the user name and password out of the app address.'
const AGE_MISMATCH = 'The age does not match the age group: under 18 needs an age below 18, and adult an age of 18 or more.'
const ADULT_AGE = 18
export const TOUCHED_ACCOUNT =
  "SafetyAudit has changed this account's settings before (even if it put them back), so it can't be marked untouched. Add a new account instead."
const TOO_MANY_ACCOUNTS = `This project already has ${APP_MAX_TEST_ACCOUNTS} test accounts.`
const LABEL_TAKEN = 'A test account with this label already exists.'
const RUN_IN_PROGRESS = "Test accounts can't be removed while a run is in progress."
const NO_STEPS = 'This suggestion has no recorded steps.'
export const RUN_ACTIVE_NO_WINDOW = "A check is running on this project: sign in once it's finished."
export const WINDOW_OPEN = 'A sign-in window is open on this project. Finish or cancel it first.'
const NO_APP_ADDRESS = "Save the app's address first."
const WINDOW_GONE = 'This sign-in window has closed. Open a new one.'
export const NOT_WAITING = 'The run is not waiting at a check.'
const INPUT_FAILED = 'The page could not take that input. Try again.'
/** Far above the per-run item limit, which startAppRun answers with its own sentence. */
const MAX_ITEM_IDS_IN_BODY = 100

const BOTH: readonly ProjectAccess[] = ['head_auditor', 'auditor']

const label = z.string().trim().min(1).max(60)
const accountFields = {
  label,
  ageGroup: z.enum(['under_18', 'adult']),
  age: z.number().int().min(0).max(120).nullable(),
  loginName: z.string().trim().min(1).max(200),
  // Not trimmed: a password is exactly what was typed.
  password: z.string().min(1).max(200),
  handles: z.array(z.string().trim().min(1).max(60)).max(APP_MAX_HANDLES),
  untouched: z.boolean(),
}
const createAccountBody = z.object({
  ...accountFields,
  age: accountFields.age.optional(),
  handles: accountFields.handles.optional(),
  untouched: accountFields.untouched.optional(),
})
const patchAccountBody = z.object(accountFields).partial()
const appSourceBody = z.object({
  appUrl: z.string().trim().min(1).max(MAX_URL_LENGTH),
  loginDomains: z.array(z.string().max(253)).default([]),
})
const appRunBody = z.object({
  itemIds: z.array(z.string().min(1).max(MAX_ROUTE_PARAM_LENGTH).regex(ROUTE_ID_PATTERN)).max(MAX_ITEM_IDS_IN_BODY),
})

const fail = (res: Response, status: number, error: string): void => {
  res.status(status).json({ error })
}
const invalid = (res: Response): void => fail(res, 400, 'Invalid request')
const notFound = (res: Response, error = 'Not found'): void => fail(res, 404, error)

/**
 * A repository error made safe to log: its message with every secret cut out. The original is kept as
 * `cause` for a debugger; the error log prints only the message.
 */
export function wrapAccountError(err: unknown, secrets: readonly string[]): Error {
  let message = err instanceof Error ? err.message : 'unknown error'
  for (const secret of secrets) if (secret) message = message.split(secret).join('[redacted]')
  return new Error(message, { cause: err })
}

/**
 * Runs an account write. A taken label is passed on as it is, for the 409; any other error is passed
 * on through wrapAccountError, so the error log never holds the password or ciphertext.
 */
async function writeAccount<T>(secrets: string[], write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (err) {
    if (err instanceof TestAccountLabelTakenError) throw err
    throw wrapAccountError(err, secrets)
  }
}

/** False when a known age contradicts the age group the AI will be told. */
const ageFitsGroup = (ageGroup: AgeGroup, age: number | null): boolean =>
  age === null || (ageGroup === 'under_18' ? age < ADULT_AGE : age >= ADULT_AGE)

const labelTaken = (accounts: readonly TestAccount[], wanted: string, exceptId?: string): boolean =>
  accounts.some((a) => a.label === wanted && a.id !== exceptId)

/**
 * The refusal for an app address, or null when it is usable: http(s), no user name or password, not a
 * shared ending (navigation is allowed to the app host's subdomains, so github.io would open every
 * tenant), and let through by the guard. A reserved or private name is left to the guard, which allows
 * one only when EVIDENCE_ALLOWED_PRIVATE_HOSTS lists it.
 */
async function appUrlRefusal(guard: UrlGuard, url: string): Promise<string | null> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return PUBLIC_APP_ADDRESS
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return PUBLIC_APP_ADDRESS
  if (parsed.username !== '' || parsed.password !== '') return APP_ADDRESS_USERINFO
  if (isPublicSuffix(parsed.hostname)) return SHARED_APP_ADDRESS
  // One sentence for every guard refusal: the reason would tell whether an internal name exists.
  return (await guard.check(url)).allowed ? null : PUBLIC_APP_ADDRESS
}

const finite = z.number().finite().min(0)
const liveClickBody = z.object({ x: finite, y: finite }).strict()
const liveKeysBody = z
  .object({ text: z.string().min(1).max(LIVE_TEXT_MAX).optional(), key: z.enum(LIVE_KEYS as [string, ...string[]]).optional() })
  .strict()
  .refine((b) => (b.text === undefined) !== (b.key === undefined))
const liveDragBody = z
  .object({ path: z.array(z.object({ x: finite, y: finite, t: finite.max(LIVE_DRAG_MAX_MS) }).strict()).min(2).max(LIVE_DRAG_MAX_POINTS) })
  .strict()
  .refine((b) => b.path.every((p, i) => i === 0 || p.t >= b.path[i - 1].t))

type LiveInput = { kind: 'click'; x: number; y: number } | { kind: 'keys'; text?: string; key?: string } | { kind: 'drag'; path: { x: number; y: number; t: number }[] }

/** Every point of the input lies on the page as the live picture shows it. */
function insidePage(input: LiveInput, size: { width: number; height: number }): boolean {
  const points = input.kind === 'click' ? [input] : input.kind === 'drag' ? input.path : []
  return points.every((p) => p.x <= size.width && p.y <= size.height)
}

export function createAppRouter(deps: AppRouterDeps): Router {
  const router = Router()
  const { repo, appRepo } = deps
  const common = [requireSession(deps.sessions), userLimiter(deps.requestsPerMinute ?? API_REQUESTS_PER_MINUTE), validParams]
  const json = express.json({ limit: MAX_BODY_SIZE })
  const { authorise, onProject } = projectGate(deps.audit)
  const runDeps: RunStartDeps & { appRepo: AppRepository } = { repo, audit: deps.audit, queue: deps.queue, acquire: deps.acquire, appRepo }
  // Account writes of a project one at a time, so the 6-account and label checks hold. Separate from
  // the run lock: a write waits its turn instead of being refused while a run starts.
  const oneAtATime = createProjectQueue()

  /** Without the key no password can be encrypted: adding an account answers 503. */
  const needsKey: RequestHandler = (_req, res, next) => {
    if (deps.secretKey) next()
    else fail(res, 503, APP_NOT_CONFIGURED)
  }
  const keyOf = (): Buffer => deps.secretKey as Buffer

  /** The account in `:accountId`, when it belongs to the project in `:id`. Answers 404 itself otherwise. */
  async function accountOf(res: Response, projectId: string, accountId: string): Promise<TestAccount | null> {
    const account = await appRepo.getTestAccount(accountId)
    if (account && account.projectId === projectId) return account
    notFound(res)
    return null
  }

  /** An account write; a label the database refuses is answered 409, and null is returned. */
  async function saveOrLabelTaken(res: Response, secrets: string[], write: () => Promise<TestAccount>): Promise<TestAccount | null> {
    try {
      return await writeAccount(secrets, write)
    } catch (err) {
      if (!(err instanceof TestAccountLabelTakenError)) throw err
      fail(res, 409, LABEL_TAKEN)
      return null
    }
  }

  const answerStart = (res: Response, outcome: StartOutcome): void => {
    if (outcome.ok) res.status(202).json({ run: toRunView(outcome.run) })
    else fail(res, outcome.status, outcome.error)
  }

  router.get(
    '/projects/:id/app-setup',
    ...common,
    onProject(BOTH),
    route(async (req, res) => {
      const [app, accounts] = await Promise.all([appRepo.getAppSource(req.params.id), appRepo.listTestAccounts(req.params.id)])
      // Whether each account has a saved sign-in, never the sign-in itself.
      const views = await Promise.all(
        accounts.map(async (a) => ({ ...toTestAccountView(a), hasSavedSignIn: (await appRepo.getSavedSignIn(a.id)) !== null })),
      )
      res.json({ app: app ? toAppSourceView(app) : null, accounts: views, secretKeyConfigured: deps.secretKey !== null })
    }),
  )

  router.put(
    '/projects/:id/app-source',
    ...common,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      const body = appSourceBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      const refusal = await appUrlRefusal(deps.guard(), body.data.appUrl)
      if (refusal) return fail(res, 400, refusal)
      const domains = checkLoginDomains(body.data.loginDomains)
      if (!domains.ok) return fail(res, 400, domains.error)
      const input = { appUrl: body.data.appUrl, loginDomains: domains.domains }
      const app = await appRepo.saveAppSource(req.params.id, input, sessionOf(res).userId)
      res.json({ app: toAppSourceView(app) })
    }),
  )

  router.post(
    '/projects/:id/test-accounts',
    ...common,
    json,
    onProject(BOTH),
    needsKey,
    route(async (req, res) => {
      const body = createAccountBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      const { password, ...fields } = body.data
      if (!ageFitsGroup(fields.ageGroup, fields.age ?? null)) return fail(res, 400, AGE_MISMATCH)
      const projectId = req.params.id
      await oneAtATime(projectId, async () => {
        const existing = await appRepo.listTestAccounts(projectId)
        if (existing.length >= APP_MAX_TEST_ACCOUNTS) return fail(res, 409, TOO_MANY_ACCOUNTS)
        if (labelTaken(existing, fields.label)) return fail(res, 409, LABEL_TAKEN)
        // The id is made first: it is part of what the ciphertext is bound to.
        const id = randomUUID()
        const passwordCiphertext = encryptSecret(password, keyOf(), secretAad(projectId, id))
        const account = await saveOrLabelTaken(res, [password, passwordCiphertext], () =>
          appRepo.addTestAccount({
            ...fields,
            id,
            projectId,
            age: fields.age ?? null,
            // Never the login name: with no handle, actions toward this account are refused.
            handles: fields.handles ?? [],
            untouched: fields.untouched ?? false,
            passwordCiphertext,
            createdBy: sessionOf(res).userId,
          }),
        )
        if (account) res.status(201).json({ account: toTestAccountView(account) })
      })
    }),
  )

  router.patch(
    '/projects/:id/test-accounts/:accountId',
    ...common,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      const body = patchAccountBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      const { password, ...fields } = body.data
      // Only a new password needs the key: a label, age or handles change touches no secret.
      if (password !== undefined && !deps.secretKey) return fail(res, 503, APP_NOT_CONFIGURED)
      const projectId = req.params.id
      await oneAtATime(projectId, async () => {
        const current = await accountOf(res, projectId, req.params.accountId)
        if (!current) return
        if (!ageFitsGroup(fields.ageGroup ?? current.ageGroup, fields.age === undefined ? current.age : fields.age)) {
          return fail(res, 400, AGE_MISMATCH)
        }
        // Untouched means SafetyAudit never changed it: one recorded change, even put back, rules it out.
        if (fields.untouched === true && !current.untouched && (await appRepo.hasChangesForAccount(current.id))) {
          return fail(res, 409, TOUCHED_ACCOUNT)
        }
        if (fields.label !== undefined && labelTaken(await appRepo.listTestAccounts(projectId), fields.label, current.id)) {
          return fail(res, 409, LABEL_TAKEN)
        }
        // Without a new password the stored ciphertext is left as it is.
        const passwordCiphertext = password === undefined ? undefined : encryptSecret(password, keyOf(), secretAad(projectId, current.id))
        const patch: TestAccountPatch = { ...fields, ...(passwordCiphertext ? { passwordCiphertext } : {}) }
        // A saved sign-in belongs to the login it was made with: a new password or login name makes it stale. It is
        // cleared first, so a store that fails leaves the account unchanged rather than holding the old login's sign-in.
        const loginChanged = fields.loginName !== undefined && fields.loginName !== current.loginName
        if (password !== undefined || loginChanged) await appRepo.setSavedSignIn(current.id, null)
        const account = await saveOrLabelTaken(res, [password ?? '', passwordCiphertext ?? ''], () =>
          appRepo.updateTestAccount(current.id, patch),
        )
        if (account) res.json({ account: toTestAccountView(account) })
      })
    }),
  )

  router.delete(
    '/projects/:id/test-accounts/:accountId',
    ...common,
    onProject(BOTH),
    // No key needed (ruling A24): removing a stored secret must always be possible.
    route(async (req, res) => {
      const projectId = req.params.id
      const account = await accountOf(res, projectId, req.params.accountId)
      if (!account) return
      // Under the run lock, so that no run starts between the check and the removal.
      const release = deps.acquire(projectId)
      if (!release) return fail(res, 409, RUN_IN_PROGRESS)
      try {
        if (await sweepStaleRuns(runDeps, projectId)) return fail(res, 409, RUN_IN_PROGRESS)
        await appRepo.deleteTestAccount(account.id)
        res.status(204).end()
      } finally {
        release()
      }
    }),
  )

  router.post(
    '/projects/:id/app-runs',
    ...common,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      if (!deps.aiConfigured) return fail(res, 503, AI_NOT_CONFIGURED)
      if (!deps.secretKey) return fail(res, 503, APP_NOT_CONFIGURED)
      // One browser session per project: a run waits until the sign-in window is closed.
      if (hasSignInWindow(req.params.id)) return fail(res, 409, WINDOW_OPEN)
      const body = appRunBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      answerStart(res, await startAppRun(runDeps, req.params.id, sessionOf(res).userId, body.data.itemIds))
    }),
  )

  // The live view of a running website check: anyone on the project may watch, and clear a bot check while the
  // run waits at one. Its own limit: the picture is asked for up to twice a second.
  const live = [requireSession(deps.sessions), userLimiter(LIVE_REQUESTS_PER_MINUTE), validParams]
  /** Inputs of one run reach its page one at a time. */
  const inputQueues = new Map<string, Promise<void>>()

  const liveRunIn = (res: Response, projectId: string, runId: string): LiveRun | null => {
    const run = liveRunOf(runId)
    if (run && run.projectId === projectId) return run
    notFound(res)
    return null
  }

  router.get(
    '/projects/:id/app-runs/:runId/live',
    ...live,
    onProject(BOTH),
    route(async (req, res) => {
      if (!liveRunIn(res, req.params.id, req.params.runId)) return
      noteWatched(req.params.runId)
      res.json(liveState(req.params.runId))
    }),
  )

  router.get(
    '/projects/:id/app-runs/:runId/live/picture',
    ...live,
    onProject(BOTH),
    route(async (req, res) => {
      const run = liveRunIn(res, req.params.id, req.params.runId)
      if (!run) return
      const picture = await run.session()?.livePicture()
      if (!picture) {
        res.status(204).end()
        return
      }
      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'no-store',
        'X-Page-Width': String(picture.width),
        'X-Page-Height': String(picture.height),
        // The website runs on another origin: without this the browser hides the size from it.
        'Access-Control-Expose-Headers': 'X-Page-Width, X-Page-Height',
      })
      res.send(picture.jpeg)
    }),
  )

  /** Replays one checked input on the run's page, while the run waits at a check. Typed text is never logged. */
  async function replay(res: Response, projectId: string, runId: string, input: LiveInput): Promise<void> {
    const run = liveRunIn(res, projectId, runId)
    if (!run) return
    const page = run.session()?.page() ?? null
    if (run.wait === null || page === null) return fail(res, 409, NOT_WAITING)
    const size = page.viewportSize()
    if (size === null || !insidePage(input, size)) return invalid(res)
    const previous = inputQueues.get(runId) ?? Promise.resolve()
    let stillWaiting = true
    const turn = previous.then(async () => {
      // An input queued behind another may find the wait over by its turn: the AI is working again, so it is dropped.
      stillWaiting = liveRunOf(runId)?.wait != null
      if (!stillWaiting) return
      if (input.kind === 'click') await liveClick(page, input.x, input.y)
      else if (input.kind === 'drag') await liveDrag(page, input.path)
      else await liveKeys(page, { text: input.text, key: input.key as (typeof LIVE_KEYS)[number] | undefined })
    })
    inputQueues.set(runId, turn.catch(() => undefined))
    try {
      await turn
    } catch (err) {
      // The error's own text could echo what was typed: only its kind is logged.
      console.error('Live view input failed', { runId, kind: input.kind, error: err instanceof Error ? err.name : 'unknown' })
      return fail(res, 409, INPUT_FAILED)
    }
    if (!stillWaiting) return fail(res, 409, NOT_WAITING)
    noteInput(runId)
    res.status(204).end()
  }

  router.post(
    '/projects/:id/app-runs/:runId/live/click',
    ...live,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      const body = liveClickBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      await replay(res, req.params.id, req.params.runId, { kind: 'click', ...body.data })
    }),
  )

  router.post(
    '/projects/:id/app-runs/:runId/live/keys',
    ...live,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      const body = liveKeysBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      await replay(res, req.params.id, req.params.runId, { kind: 'keys', ...body.data })
    }),
  )

  router.post(
    '/projects/:id/app-runs/:runId/live/drag',
    ...live,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      const body = liveDragBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      await replay(res, req.params.id, req.params.runId, { kind: 'drag', path: body.data.path })
    }),
  )

  router.get(
    '/projects/:id/evidence-runs/:runId/app-changes',
    ...common,
    onProject(BOTH),
    route(async (req, res) => {
      const run = await repo.getRun(req.params.runId)
      if (!run || run.projectId !== req.params.id) return notFound(res)
      const changes = await appRepo.listChanges(run.capturedInRunId)
      res.json({ changes: changes.map(toAppChangeView) })
    }),
  )

  router.get(
    '/suggestions/:id/steps',
    ...common,
    route(async (req, res) => {
      const suggestion = await repo.getSuggestion(req.params.id)
      if (!suggestion) return notFound(res)
      if (!(await authorise(res, suggestion.projectId, BOTH))) return
      // A copy carried forward shows the steps of the run that first assessed it.
      const origin = suggestion.originSuggestionId ? await repo.getSuggestion(suggestion.originSuggestionId) : suggestion
      if (!origin || origin.source !== 'app') return notFound(res, NO_STEPS)
      const run = await repo.getRun(origin.runId)
      if (!run) return notFound(res, NO_STEPS)
      const [steps, changes] = await Promise.all([
        appRepo.listSteps(run.capturedInRunId, suggestion.itemId),
        appRepo.listChanges(run.capturedInRunId, { itemId: suggestion.itemId }),
      ])
      const pageIds = [...new Set(steps.map((s) => s.pageId).filter((id): id is string => id !== null))]
      const pages = new Map<string, PageSummary>((pageIds.length > 0 ? await repo.getPageSummaries(pageIds) : []).map((p) => [p.id, p]))
      res.json({ steps: steps.map((s) => toAppStepView(s, pages)), changes: changes.map(toAppChangeView) })
    }),
  )

  addSignInWindowRoutes(router, { deps, live, json, onProject, needsKey, keyOf })

  router.use(jsonErrorHandler)
  return router
}

interface SignInRouteCtx {
  deps: AppRouterDeps
  live: RequestHandler[]
  json: RequestHandler
  onProject: ReturnType<typeof projectGate>['onProject']
  needsKey: RequestHandler
  keyOf: () => Buffer
}

/**
 * The sign-in window: an auditor signs a test account in by hand in the server's browser, shown as a live picture.
 * Only their own clicks and keys reach the page; Done keeps the sign-in, Cancel keeps nothing. Typed text is never logged.
 */
function addSignInWindowRoutes(router: Router, ctx: SignInRouteCtx): void {
  const { deps, live, json, onProject, needsKey, keyOf } = ctx
  const { repo, appRepo } = deps

  /** The window in `:windowId`, when it is open on the project in `:id`. Answers 404 itself otherwise. */
  const windowIn = (res: Response, projectId: string, windowId: string): SignInWindow | null => {
    const window = signInWindowOf(windowId)
    if (window && window.projectId === projectId) return window
    notFound(res, WINDOW_GONE)
    return null
  }

  router.post(
    '/projects/:id/test-accounts/:accountId/sign-in',
    ...live,
    json,
    onProject(BOTH),
    needsKey,
    route(async (req, res) => {
      const projectId = req.params.id
      const account = await appRepo.getTestAccount(req.params.accountId)
      if (!account || account.projectId !== projectId) return notFound(res)
      if (hasSignInWindow(projectId)) return fail(res, 409, WINDOW_OPEN)
      if ((await repo.activeRun(projectId)) !== null) return fail(res, 409, RUN_ACTIVE_NO_WINDOW)
      const source = await appRepo.getAppSource(projectId)
      if (!source) return fail(res, 409, NO_APP_ADDRESS)
      try {
        const window = await openSignInWindow({
          projectId,
          account,
          app: source,
          browser: await (deps.signInBrowser ?? getBrowser)(),
          baseGuard: deps.guard(),
          secretKey: keyOf(),
          signIns: createSignInStore({ repo: appRepo, key: keyOf(), projectId, app: source }),
        })
        res.status(201).json({ windowId: window.id })
      } catch (err) {
        if (err instanceof SignInWindowBusyError) return fail(res, 409, WINDOW_OPEN)
        throw err
      }
    }),
  )

  router.get(
    '/projects/:id/sign-in-windows/:windowId/picture',
    ...live,
    onProject(BOTH),
    route(async (req, res) => {
      const window = windowIn(res, req.params.id, req.params.windowId)
      if (!window) return
      const picture = await window.picture()
      if (!picture) {
        res.status(204).end()
        return
      }
      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'no-store',
        'X-Page-Width': String(picture.width),
        'X-Page-Height': String(picture.height),
        'Access-Control-Expose-Headers': 'X-Page-Width, X-Page-Height',
      })
      res.send(picture.jpeg)
    }),
  )

  /** One checked input on the window's page. */
  async function sendInput(res: Response, projectId: string, windowId: string, input: LiveInput): Promise<void> {
    const window = windowIn(res, projectId, windowId)
    if (!window) return
    const size = window.page().viewportSize()
    if (size === null || !insidePage(input, size)) return invalid(res)
    try {
      if (input.kind === 'keys') await window.input({ kind: 'keys', text: input.text, key: input.key as (typeof LIVE_KEYS)[number] | undefined })
      else await window.input(input)
    } catch (err) {
      console.error('Sign-in window input failed', { windowId, kind: input.kind, error: err instanceof Error ? err.name : 'unknown' })
      return fail(res, 409, INPUT_FAILED)
    }
    res.status(204).end()
  }

  router.post(
    '/projects/:id/sign-in-windows/:windowId/click',
    ...live,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      const body = liveClickBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      await sendInput(res, req.params.id, req.params.windowId, { kind: 'click', ...body.data })
    }),
  )

  router.post(
    '/projects/:id/sign-in-windows/:windowId/keys',
    ...live,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      const body = liveKeysBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      await sendInput(res, req.params.id, req.params.windowId, { kind: 'keys', ...body.data })
    }),
  )

  router.post(
    '/projects/:id/sign-in-windows/:windowId/drag',
    ...live,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      const body = liveDragBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      await sendInput(res, req.params.id, req.params.windowId, { kind: 'drag', path: body.data.path })
    }),
  )

  router.post(
    '/projects/:id/sign-in-windows/:windowId/done',
    ...live,
    json,
    onProject(BOTH),
    route(async (req, res) => {
      const window = windowIn(res, req.params.id, req.params.windowId)
      if (!window) return
      await window.done()
      res.status(204).end()
    }),
  )

  router.delete(
    '/projects/:id/sign-in-windows/:windowId',
    ...live,
    onProject(BOTH),
    route(async (req, res) => {
      const window = windowIn(res, req.params.id, req.params.windowId)
      if (!window) return
      await window.cancel()
      res.status(204).end()
    }),
  )
}

