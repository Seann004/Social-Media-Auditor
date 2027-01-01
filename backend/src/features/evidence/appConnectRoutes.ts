/**
 * The routes that connect a test account: the sign-in window, in which a person signs the account in by hand in the
 * server's browser, and the check whether its kept sign-in still works. Only the person's own clicks and keys reach the
 * window's page. Typed text is never logged, and no answer holds a cookie or a saved sign-in.
 */
import type { RequestHandler, Response, Router } from 'express'
import type { Browser } from 'playwright'
import { z } from 'zod'
import type { AppRepository } from './appRepository.js'
import type { AppRouterDeps } from './appRoutes.js'
import { isAccountInUse, recordConnection, usesAccounts } from './appConnection.js'
import { confirmSignedIn, type ConfirmedSignIn } from './appConnectionCheck.js'
import { insidePage, liveClickBody, liveDragBody, liveKeysBody, type LiveInput } from './appLiveInput.js'
import { createSignInStore, type SavedSignIn, type SavedSignInStore } from './appSignIn.js'
import { INPUT_FAILED, isWindowInUse, openSignInWindow, signInWindowOf, WINDOW_GONE, WINDOW_OPEN, type SignInWindow } from './appSignInLive.js'
import type { AppSource, TestAccount } from './appTypes.js'
import { toTestAccountView } from './appViews.js'
import { activeRunsOf, collectAfterConnect } from './autoAuditStart.js'
import { getBrowser } from './browser.js'
import { logCaptureFailure } from './captureLog.js'
import { ONLY_HEAD_SETS_UP, SET_UP, fail, invalid, notFound, route, sessionOf, type ProjectGate } from './routeSupport.js'
import { PROJECT_BUSY, type SweepDeps } from './runStart.js'
import { redactUrl } from './secrets.js'
import type { EvidenceRun } from './types.js'

const RUN_ACTIVE = "A check is running on this project. Try again once it's finished."
export const SAVING_SCREENS = "The app's screens are being saved. Try again once that's finished."
export const IN_USE_ELSEWHERE = "A check on another project is using the test accounts. Try again once it's finished."
const NO_APP_ADDRESS = "Save the app's address first."
const NEVER_CONNECTED = 'Connect this account first.'
const NOT_OPENED = "The app's page couldn't be opened on this server. Try again in a few minutes."
const NOT_SAVED = "The sign-in couldn't be saved. Press Check again."

const doneBody = z.object({ keep: z.literal(true).optional() }).strict()

export interface ConnectRouteCtx {
  deps: AppRouterDeps
  common: RequestHandler[]
  live: RequestHandler[]
  json: RequestHandler
  onProject: ProjectGate['onProject']
  needsKey: RequestHandler
  keyOf: () => Buffer
}

type BusyDeps = SweepDeps & { appRepo: AppRepository }

/** Whether `runs` only save the app's screens. */
export const isSavingOnly = (runs: readonly EvidenceRun[]): boolean => runs.every((run) => run.kind === 'collect')

/** Why accounts that this project's `runs` use have to be left alone, as a sentence. */
export const whyInUse = (runs: readonly EvidenceRun[]): string => (isSavingOnly(runs) ? SAVING_SCREENS : RUN_ACTIVE)

/** What other projects do with the test accounts of this one now: checks, audits and savings of the app's screens. */
export async function runsElsewhere(deps: BusyDeps, holderProjectId: string): Promise<EvidenceRun[]> {
  const projects = await deps.appRepo.listSharingProjects(holderProjectId)
  const active = await Promise.all(projects.map((id) => activeRunsOf(deps, id)))
  return active.flat().filter(usesAccounts)
}

/** Why the account can't be signed in, checked or given another login now, as a sentence, or null. Ask it under the project's lock. */
export async function whyAccountIsBusy(deps: BusyDeps, account: TestAccount): Promise<string | null> {
  if (await isWindowInUse(account.projectId)) return WINDOW_OPEN
  const using = (await activeRunsOf(deps, account.projectId)).filter((run) => isAccountInUse(account, [run]))
  if (using.length > 0) return whyInUse(using)
  return isAccountInUse(account, await runsElsewhere(deps, account.projectId)) ? IN_USE_ELSEWHERE : null
}

interface FreeAccount {
  account: TestAccount
  source: AppSource
  browser: Browser
  signIns: SavedSignInStore
}

/** What a check found, written down. Anything but a clear answer leaves the account as it was. */
async function settleCheck(
  { appRepo, notices }: Pick<AppRouterDeps, 'appRepo' | 'notices'>,
  { account, signIns }: Pick<FreeAccount, 'account' | 'signIns'>,
  seen: ConfirmedSignIn,
): Promise<{ account: TestAccount; note: string | null }> {
  const at = new Date().toISOString()
  if (seen.state === 'signed_out') {
    const now = await recordConnection(appRepo, account.id, { connection: 'needs_reconnect', note: seen.note, at })
    // Sending an email can take a while, and it never throws: the answer doesn't wait for it.
    if (account.connection !== 'needs_reconnect') void notices?.tellReconnect(now, seen.note ?? '', at)
    return { account: now, note: seen.note }
  }
  // An app may have renewed the sign-in as it was checked, which ends the one that was kept.
  const isKept = seen.signIn === null || seen.signIn.cookies.length + seen.signIn.origins.length === 0 || (await signIns.save(account.id, seen.signIn))
  if (seen.state === 'unsure') return { account, note: seen.note }
  if (!isKept) return { account, note: NOT_SAVED }
  return { account: await recordConnection(appRepo, account.id, { connection: 'connected', note: null, at }), note: null }
}

export function addConnectRoutes(router: Router, ctx: ConnectRouteCtx): void {
  const { deps, common, onProject, needsKey, keyOf } = ctx
  const appRepo: AppRepository = deps.appRepo

  const confirm = ({ account, source, browser }: Omit<FreeAccount, 'signIns'>, signIn: SavedSignIn): Promise<ConfirmedSignIn> =>
    confirmSignedIn({ ...deps.connectionCheck, browser, baseGuard: deps.guard(), app: source, account, secretKey: keyOf(), signIn })

  /**
   * Work that signs an account in or checks it, alone on its project: never beside a run that uses the account, or beside
   * another such work. Answers every refusal itself, and an app or browser that doesn't open.
   */
  async function withFreeAccount(res: Response, projectId: string, accountId: string, work: (free: FreeAccount) => Promise<void>): Promise<void> {
    const release = deps.acquire(projectId)
    if (release === null) return fail(res, 409, PROJECT_BUSY)
    try {
      const account = await appRepo.getTestAccount(accountId)
      if (account === null || account.projectId !== projectId) return notFound(res)
      const busy = await whyAccountIsBusy(deps, account)
      if (busy !== null) return fail(res, 409, busy)
      const source = await appRepo.getAppSource(projectId)
      if (source === null) return fail(res, 409, NO_APP_ADDRESS)
      const signIns = createSignInStore({ repo: appRepo, key: keyOf(), projectId, app: source })
      const browser = await opened(res, source, deps.signInBrowser ?? getBrowser)
      if (browser !== null) await work({ account, source, browser, signIns })
    } finally {
      release()
    }
  }

  /** What `open` opens, or null once a 502 is answered: the server's browser or the app's page didn't open. */
  async function opened<T>(res: Response, source: AppSource, open: () => Promise<T>): Promise<T | null> {
    try {
      return await open()
    } catch (err) {
      logCaptureFailure('Could not open the app to sign in', redactUrl(source.appUrl), err)
      fail(res, 502, NOT_OPENED)
      return null
    }
  }

  router.post(
    '/projects/:id/test-accounts/:accountId/check',
    ...common,
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
    needsKey,
    route(async (req, res) => {
      await withFreeAccount(res, req.params.id, req.params.accountId, async (free) => {
        const signIn = await free.signIns.load(free.account.id)
        if (signIn === null) return fail(res, 409, NEVER_CONNECTED)
        const { account, note } = await settleCheck(deps, free, await confirm(free, signIn))
        const isSignedIn = account.connection === 'connected' && note === null
        // Started before the answer, which makes the page look for it. Left out when unsure: a failed walk would only replace good screens.
        if (isSignedIn) await collectAfterConnect(deps, req.params.id, sessionOf(res).userId)
        res.json({ account: toTestAccountView(account), note })
      })
    }),
  )

  addSignInWindowRoutes(router, ctx, async (res, projectId, accountId) => {
    await withFreeAccount(res, projectId, accountId, async (free) => {
      const { account, source, browser, signIns } = free
      const window = await opened(res, source, () =>
        openSignInWindow({
          projectId,
          account,
          app: source,
          browser,
          baseGuard: deps.guard(),
          secretKey: keyOf(),
          signIns,
          confirm: (signIn) => confirm(free, signIn),
          onConnected: async (note) => {
            await recordConnection(appRepo, account.id, { connection: 'connected', note, at: new Date().toISOString() })
          },
          afterClosed: () => collectAfterConnect(deps, projectId, sessionOf(res).userId),
        }),
      )
      if (window !== null) res.status(201).json({ windowId: window.id })
    })
  })
}

/**
 * The sign-in window: an auditor signs a test account in by hand in the server's browser, shown as a live picture.
 * Only their own clicks and keys reach the page; Done keeps the sign-in once it is seen working, Cancel keeps nothing.
 */
function addSignInWindowRoutes(
  router: Router,
  { live, json, onProject, needsKey }: ConnectRouteCtx,
  openWindow: (res: Response, projectId: string, accountId: string) => Promise<void>,
): void {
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
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
    needsKey,
    route(async (req, res) => openWindow(res, req.params.id, req.params.accountId)),
  )

  router.get(
    '/projects/:id/sign-in-windows/:windowId/picture',
    ...live,
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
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
      await window.input(input)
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
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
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
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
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
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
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
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
    route(async (req, res) => {
      const body = doneBody.safeParse(req.body)
      if (!body.success) return invalid(res)
      const window = windowIn(res, req.params.id, req.params.windowId)
      if (!window) return
      res.json(await window.done(body.data))
    }),
  )

  router.delete(
    '/projects/:id/sign-in-windows/:windowId',
    ...live,
    onProject(SET_UP, ONLY_HEAD_SETS_UP),
    route(async (req, res) => {
      const window = windowIn(res, req.params.id, req.params.windowId)
      if (!window) return
      await window.cancel()
      res.status(204).end()
    }),
  )
}
