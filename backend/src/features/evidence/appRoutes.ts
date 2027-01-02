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
import { usesAccounts } from './appConnection.js'
import { addConnectRoutes, IN_USE_ELSEWHERE, isSavingOnly, runsElsewhere, SAVING_SCREENS, whyAccountIsBusy, whyInUse } from './appConnectRoutes.js'
import type { ConfirmInput } from './appConnectionCheck.js'
import { savedScreensOf } from './appLibrary.js'
import { checkLoginDomains, isPublicSuffix } from './appLoginDomains.js'
import { TestAccountLabelTakenError, type AppRepository } from './appRepository.js'
import { insidePage, liveClickBody, liveDragBody, liveKeysBody, replayLiveInput, type LiveInput } from './appLiveInput.js'
import { startAppRun } from './appRunStart.js'
import { setupProjectOf, takeOverAddress, type ProjectSetup, type SharedSetupDeps } from './appSharedSetup.js'
import { INPUT_FAILED } from './appSignInLive.js'
import { lockReason, missingSetup } from './itemPlace.js'
import type { AgeGroup, AppStep, TestAccount, TestAccountPatch } from './appTypes.js'
import { toAppChangeView, toAppSourceView, toAppStepView, toSavedScreensView, toSharedAccountView, toTestAccountView, type SavedScreensView, type SharedFromView } from './appViews.js'
import type { AuditData } from './auditData.js'
import { activeCollect, activeRunsOf } from './autoAuditStart.js'
import {
  API_REQUESTS_PER_MINUTE,
  APP_MAX_HANDLES,
  APP_MAX_TEST_ACCOUNTS,
  LIVE_REQUESTS_PER_MINUTE,
  MAX_BODY_SIZE,
  MAX_ROUTE_PARAM_LENGTH,
  MAX_URL_LENGTH,
  ROUTE_ID_PATTERN,
} from './config.js'
import type { EvidenceNotices } from './evidenceNotices.js'
import type { RunQueue } from './queue.js'
import type { EvidenceRepository } from './repository.js'
import { ONLY_AUDITOR_RUNS, ONLY_HEAD_SETS_UP, RUN, SET_UP, VIEW, createProjectQueue, fail, invalid, jsonErrorHandler, notFound, projectGate, route, sessionOf, userLimiter, validParams } from './routeSupport.js'
import { PROJECT_BUSY, type RunStartDeps, type StartOutcome } from './runStart.js'
import { encryptSecret, secretAad } from './secrets.js'
import { liveRunOf, liveState, noteInput, noteWatched, type LiveRun } from './liveRun.js'
import type { PageSummary, Suggestion } from './types.js'
import type { UrlGuard } from './urlGuard.js'
import { toRunView } from './views.js'

export interface AppRouterDeps {
  repo: EvidenceRepository
  appRepo: AppRepository
  audit: AuditData
  queue: RunQueue
  /** This server, by `serverName`: the runs it starts are its own. */
  server: string
  /** Ends an audit whose server is gone, with the answers it has. */
  endLostAudit?: RunStartDeps['endLostAudit']
  /** A new guard each time: a guard caches DNS answers for as long as it lives. */
  guard: () => UrlGuard
  sessions: Sessions
  /** The project lock shared with the evidence router. */
  acquire: (projectId: string) => (() => void) | null
  /** False when neither CLAUDE_API_KEY nor GROQ_API_KEY is set: app runs cannot start. */
  aiConfigured: boolean
  /** Whether that AI is Claude (RunStartDeps). */
  hasClaude?: boolean
  /** Null when EVIDENCE_SECRET_KEY is not set: no password can be saved and app runs cannot start. Removing an account still works. */
  secretKey: Buffer | null
  requestsPerMinute?: number
  /** The browser a sign-in window opens in, and a sign-in is checked in. Default: the server's shared browser, the one runs use. */
  signInBrowser?: () => Promise<Browser>
  /** Tells people when an account needs one of them. Without it, the account only shows it on the website. */
  notices?: Pick<EvidenceNotices, 'tellReconnect'>
  /** For tests. Defaults as confirmSignedIn says. */
  connectionCheck?: Pick<ConfirmInput, 'secondLookMs' | 'timeoutMs'>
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
/** What a new password or login name makes of an account: it has to be connected again, and one try at the password is allowed. */
const NOT_CONNECTED: TestAccountPatch = Object.freeze({ connection: 'not_connected', connectionNote: null, connectionCheckedAt: null, passwordTriedAt: null })
export const NOT_WAITING = 'The run is not waiting at a check.'
/** Far above the per-run item limit, which startAppRun answers with its own sentence. */
const MAX_ITEM_IDS_IN_BODY = 100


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

export function createAppRouter(deps: AppRouterDeps): Router {
  const router = Router()
  const { repo, appRepo } = deps
  const common = [requireSession(deps.sessions), userLimiter(deps.requestsPerMinute ?? API_REQUESTS_PER_MINUTE), validParams]
  const json = express.json({ limit: MAX_BODY_SIZE })
  const { authorise, onProject } = projectGate(deps.audit)
  const runDeps: RunStartDeps & SharedSetupDeps = { repo, audit: deps.audit, queue: deps.queue, acquire: deps.acquire, server: deps.server, endLostAudit: deps.endLostAudit, appRepo, hasClaude: deps.hasClaude }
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

  /**
   * Gives an account another password or login name: refused while anything uses the old one, and under the run lock, so that
   * nothing starts to meanwhile. The saved sign-in belongs to the old login, so it is cleared first: a store that fails then
   * leaves the account unchanged rather than holding the old login's sign-in.
   */
  async function withNewLogin(res: Response, account: TestAccount, save: () => Promise<TestAccount | null>): Promise<TestAccount | null> {
    const release = deps.acquire(account.projectId)
    try {
      const busy = release === null ? PROJECT_BUSY : await whyAccountIsBusy(runDeps, account)
      if (busy !== null) {
        fail(res, 409, busy)
        return null
      }
      await appRepo.setSavedSignIn(account.id, null)
      return await save()
    } finally {
      release?.()
    }
  }

  /**
   * Work that gives the project an app address or a first account of its own, which ends its use of another project's accounts.
   * Refused while a run of this project uses those, because their own project would no longer see that they are in use.
   */
  async function endingSharing<T>(res: Response, projectId: string, work: () => Promise<T>): Promise<T | null> {
    const release = deps.acquire(projectId)
    if (release === null) {
      fail(res, 409, PROJECT_BUSY)
      return null
    }
    try {
      const isLinked = ((await appRepo.getAppSource(projectId))?.sharedFromProjectId ?? null) !== null
      const using = isLinked ? (await activeRunsOf(runDeps, projectId)).filter(usesAccounts) : []
      if (using.length > 0) {
        fail(res, 409, whyInUse(using))
        return null
      }
      return await work()
    } finally {
      release()
    }
  }

  /** The project holding the accounts, by name only for someone who can open it. */
  async function sharedFrom(res: Response, holderProjectId: string): Promise<SharedFromView> {
    const { userId, role } = sessionOf(res)
    const access = await deps.audit.getProjectAccess(holderProjectId, userId, role)
    const holder = access === null ? null : await deps.audit.getProjectInfo(holderProjectId)
    return { projectId: holder?.projectId ?? null, title: holder?.title ?? null }
  }

  /** The screens of the app that were saved with the accounts this project uses. */
  async function savedScreensView(projectId: string, setup: ProjectSetup | null): Promise<SavedScreensView> {
    // First: a saving that was lost with its server is ended here, and says so.
    const saving = await activeCollect(runDeps, projectId)
    const [newest] = await repo.listCollectRuns(projectId, 1)
    const saved = setup === null ? { pageCount: 0, oldest: null } : await savedScreensOf({ repo, appRepo }, projectId, setup)
    return toSavedScreensView(saved, saving, newest)
  }

  /** The saved screens an audit's answer was read from: the steps that its quotes' pages belong to, whichever run took them. */
  const stepsQuoted = async ({ quotes }: Suggestion): Promise<AppStep[]> => {
    const pageIds = new Set(quotes.flatMap((q) => q.pageId ?? []))
    const quoted = await Promise.all([...pageIds].map((id) => repo.getPage(id)))
    const runIds = [...new Set(quoted.flatMap((page) => page?.runId ?? []))]
    const steps = (await Promise.all(runIds.map((id) => appRepo.listSteps(id)))).flat()
    return steps.filter((s) => s.pageId !== null && pageIds.has(s.pageId))
  }

  const answerStart = (res: Response, outcome: StartOutcome): void => {
    if (outcome.ok) res.status(202).json({ run: toRunView(outcome.run) })
    else fail(res, outcome.status, outcome.error)
  }

  router.get(
    '/projects/:id/app-setup',
    ...common,
    onProject(VIEW),
    route(async (req, res) => {
      const setup = await setupProjectOf(runDeps, req.params.id)
      const isShared = setup?.shared ?? false
      const app = setup?.source ?? (await appRepo.getAppSource(req.params.id))
      const accounts = setup?.accounts ?? (await appRepo.listTestAccounts(req.params.id))
      const toView = isShared ? toSharedAccountView : toTestAccountView
      // Whether each account has a saved sign-in, never the sign-in itself.
      const views = await Promise.all(accounts.map(async (a) => ({ ...toView(a), hasSavedSignIn: (await appRepo.getSavedSignIn(a.id)) !== null })))
      res.json({
        app: app ? toAppSourceView(app) : null,
        accounts: views,
        sharedFrom: setup !== null && isShared ? await sharedFrom(res, setup.source.projectId) : null,
        secretKeyConfigured: deps.secretKey !== null,
        ...(await savedScreensView(req.params.id, setup)),
      })
    }),
  )

  // Where each item can be checked, for the picker. An item that isn't sorted yet is left out.
  router.get(
    '/projects/:id/item-places',
    ...common,
    onProject(VIEW),
    route(async (req, res) => {
      const [items, setup] = await Promise.all([deps.audit.listChecklistItems(req.params.id), setupProjectOf(runDeps, req.params.id)])
      const accounts = setup?.accounts ?? []
      const views = items.flatMap(({ id, place }) =>
        place ? [[id, { group: place.group, part: place.part, why: place.why, lock: lockReason(place), missing: missingSetup(place, accounts) }] as const] : [],
      )
      res.json({ places: Object.fromEntries(views) })
    }),
  )

  router.put(
    '/projects/:id/app-source',
    ...common,
    json,
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
    route(async (req, res) => {
      const body = appSourceBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      const refusal = await appUrlRefusal(deps.guard(), body.data.appUrl)
      if (refusal) return fail(res, 400, refusal)
      const domains = checkLoginDomains(body.data.loginDomains)
      if (!domains.ok) return fail(res, 400, domains.error)
      const input = { appUrl: body.data.appUrl, loginDomains: domains.domains }
      const app = await endingSharing(res, req.params.id, () => appRepo.saveAppSource(req.params.id, input, sessionOf(res).userId))
      if (app) res.json({ app: toAppSourceView(app) })
    }),
  )

  router.post(
    '/projects/:id/test-accounts',
    ...common,
    json,
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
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
        const { userId } = sessionOf(res)
        const add = () =>
          saveOrLabelTaken(res, [password, passwordCiphertext], () =>
            appRepo.addTestAccount({
              ...fields,
              id,
              projectId,
              age: fields.age ?? null,
              // Never the login name: with no handle, actions toward this account are refused.
              handles: fields.handles ?? [],
              untouched: fields.untouched ?? false,
              passwordCiphertext,
              createdBy: userId,
            }),
          )
        const addFirst = async () => {
          await takeOverAddress(runDeps, projectId, userId)
          return add()
        }
        const account = existing.length > 0 ? await add() : await endingSharing(res, projectId, addFirst)
        if (account) res.status(201).json({ account: toTestAccountView(account) })
      })
    }),
  )

  router.patch(
    '/projects/:id/test-accounts/:accountId',
    ...common,
    json,
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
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
        const save = (changes: TestAccountPatch) => saveOrLabelTaken(res, [password ?? '', passwordCiphertext ?? ''], () => appRepo.updateTestAccount(current.id, changes))
        const isNewLogin = password !== undefined || (fields.loginName !== undefined && fields.loginName !== current.loginName)
        const account = isNewLogin ? await withNewLogin(res, current, () => save({ ...patch, ...NOT_CONNECTED })) : await save(patch)
        if (account) res.json({ account: toTestAccountView(account) })
      })
    }),
  )

  router.delete(
    '/projects/:id/test-accounts/:accountId',
    ...common,
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
    // No key needed (ruling A24): removing a stored secret must always be possible.
    route(async (req, res) => {
      const projectId = req.params.id
      const account = await accountOf(res, projectId, req.params.accountId)
      if (!account) return
      // Under the run lock, so that no run starts between the check and the removal.
      const release = deps.acquire(projectId)
      if (!release) return fail(res, 409, PROJECT_BUSY)
      try {
        const active = await activeRunsOf(runDeps, projectId)
        if (active.length > 0) return fail(res, 409, isSavingOnly(active) ? SAVING_SCREENS : RUN_IN_PROGRESS)
        if ((await runsElsewhere(runDeps, projectId)).length > 0) return fail(res, 409, IN_USE_ELSEWHERE)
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
    onProject(RUN, ONLY_AUDITOR_RUNS),
    route(async (req, res) => {
      if (!deps.aiConfigured) return fail(res, 503, AI_NOT_CONFIGURED)
      if (!deps.secretKey) return fail(res, 503, APP_NOT_CONFIGURED)
      const body = appRunBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      answerStart(res, await startAppRun(runDeps, req.params.id, sessionOf(res).userId, body.data.itemIds))
    }),
  )

  // The live view of a running website check: anyone on the project may watch, and an auditor may clear a bot
  // check while the run waits at one. Its own limit: the picture is asked for up to twice a second.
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
    onProject(VIEW),
    route(async (req, res) => {
      if (!liveRunIn(res, req.params.id, req.params.runId)) return
      // A head auditor only watches: a check must not wait for them to clear it.
      if (sessionOf(res).role === 'auditor') noteWatched(req.params.runId)
      res.json(liveState(req.params.runId))
    }),
  )

  router.get(
    '/projects/:id/app-runs/:runId/live/picture',
    ...live,
    onProject(VIEW),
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
      await replayLiveInput(page, input)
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
    onProject(RUN, ONLY_AUDITOR_RUNS),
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
    onProject(RUN, ONLY_AUDITOR_RUNS),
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
    onProject(RUN, ONLY_AUDITOR_RUNS),
    route(async (req, res) => {
      const body = liveDragBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      await replay(res, req.params.id, req.params.runId, { kind: 'drag', path: body.data.path })
    }),
  )

  router.get(
    '/projects/:id/evidence-runs/:runId/app-changes',
    ...common,
    onProject(VIEW),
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
      if (!(await authorise(res, suggestion.projectId, VIEW))) return
      // A copy carried forward shows the steps of the run that first assessed it.
      const origin = suggestion.originSuggestionId ? await repo.getSuggestion(suggestion.originSuggestionId) : suggestion
      if (!origin || origin.source !== 'app') return notFound(res, NO_STEPS)
      const run = await repo.getRun(origin.runId)
      if (!run) return notFound(res, NO_STEPS)
      const [own, changes] = await Promise.all([
        appRepo.listSteps(run.capturedInRunId, suggestion.itemId),
        appRepo.listChanges(run.capturedInRunId, { itemId: suggestion.itemId }),
      ])
      const steps = own.length === 0 && run.kind === 'audit' ? await stepsQuoted(origin) : own
      const pageIds = [...new Set(steps.map((s) => s.pageId).filter((id): id is string => id !== null))]
      const pages = new Map<string, PageSummary>((pageIds.length > 0 ? await repo.getPageSummaries(pageIds) : []).map((p) => [p.id, p]))
      res.json({ steps: steps.map((s) => toAppStepView(s, pages)), changes: changes.map(toAppChangeView) })
    }),
  )

  addConnectRoutes(router, { deps, common, live, json, onProject, needsKey, keyOf })

  router.use(jsonErrorHandler)
  return router
}
