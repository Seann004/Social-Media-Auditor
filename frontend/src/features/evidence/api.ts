import { BASE_URL } from '../../lib/db'
import { useStore } from '../../store/useStore'
import type {
  AppSetupResponse,
  AppSourceView,
  AppChangeView,
  AuditOffer,
  CodeEvidence,
  ConnectionCheckResponse,
  RepoSourceView,
  DecisionRequest,
  DecisionResponse,
  EvidencePermission,
  ItemKindsResponse,
  ItemPlacesResponse,
  LatestRunResponse,
  LiveDragPoint,
  LiveKey,
  LivePicture,
  LiveState,
  RunScope,
  RunStartResponse,
  ScreenshotKind,
  SignInDoneResponse,
  SourcesResponse,
  EvidenceSource,
  StepsResponse,
  SuggestionsResponse,
  TestAccountInput,
  TestAccountView,
} from './types'

/** Every failure of the evidence API. `status` is 0 when the server could not be reached. */
export class EvidenceApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'EvidenceApiError'
    this.status = status
  }
}

/** What to show for a failure: the server's own sentence, or a plain one. */
export const sentenceOf = (err: unknown): string => (err instanceof EvidenceApiError ? err.message : 'Something went wrong. Try again.')

const NO_SESSION_MESSAGE = 'You are not signed in. Sign out and sign in again.'
const NETWORK_MESSAGE = 'Could not reach the server. Check your connection and try again.'
const BAD_REPLY_MESSAGE = 'The server sent a reply that could not be read.'

const MESSAGE_BY_STATUS: Readonly<Record<number, string>> = {
  400: 'The request was not valid.',
  401: 'Your session has expired. Sign out and sign in again.',
  403: 'You do not have access to this project.',
  404: 'That was not found.',
  409: 'That conflicts with the current state. Refresh and try again.',
  413: 'The request was too large.',
  422: 'The request could not be processed.',
  429: 'Too many requests. Wait a moment and try again.',
  502: 'The server is temporarily unreachable. Try again shortly.',
  503: 'The service is temporarily unavailable. Try again shortly.',
}

function plainMessage(status: number): string {
  return MESSAGE_BY_STATUS[status] ?? (status >= 500 ? 'Something went wrong on the server.' : 'The request failed.')
}

/** The server's own sentence when it sent `{ error: string }`; otherwise a plain message. Never the raw body. */
async function failureMessage(res: Response): Promise<string> {
  try {
    const body: unknown = await res.json()
    if (typeof body === 'object' && body !== null && 'error' in body) {
      const sentence = (body as { error: unknown }).error
      if (typeof sentence === 'string' && sentence.trim() !== '') return sentence
    }
  } catch {
    // Not JSON (a proxy's page, say): fall through to the plain message.
  }
  return plainMessage(res.status)
}

async function call<T>(
  path: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET',
  body?: unknown,
  extra: Pick<RequestInit, 'keepalive'> = {},
): Promise<T> {
  const token = useStore.getState().authToken
  if (!token) throw new EvidenceApiError(401, NO_SESSION_MESSAGE)

  let res: Response
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      ...extra,
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new EvidenceApiError(0, NETWORK_MESSAGE)
  }
  if (!res.ok) throw new EvidenceApiError(res.status, await failureMessage(res))
  if (res.status === 204) return undefined as T
  try {
    return (await res.json()) as T
  } catch {
    throw new EvidenceApiError(res.status, BAD_REPLY_MESSAGE)
  }
}

const project = (projectId: string): string => `/projects/${encodeURIComponent(projectId)}`

export function getSources(projectId: string): Promise<SourcesResponse> {
  return call(`${project(projectId)}/evidence-sources`)
}

export function saveSources(projectId: string, startUrls: string[]): Promise<{ source: EvidenceSource }> {
  return call(`${project(projectId)}/evidence-sources`, 'POST', { startUrls })
}

export function setPermission(projectId: string, granted: boolean, note?: string): Promise<{ permission: EvidencePermission }> {
  return call(`${project(projectId)}/evidence-permission`, 'PUT', note === undefined ? { granted } : { granted, note })
}

export function startRun(projectId: string): Promise<RunStartResponse> {
  return call(`${project(projectId)}/evidence-runs`, 'POST')
}

export function reassess(projectId: string, runId: string, scope: RunScope): Promise<RunStartResponse> {
  return call(`${project(projectId)}/evidence-runs/${encodeURIComponent(runId)}/reassess`, 'POST', { scope })
}

export function getLatestRun(projectId: string): Promise<LatestRunResponse> {
  return call(`${project(projectId)}/evidence-runs/latest`)
}

export function getSuggestions(projectId: string): Promise<SuggestionsResponse> {
  return call(`${project(projectId)}/ai-suggestions`)
}

/** The AI's high-confidence kind of each checklist item. POST: it may cost an AI call on the server. */
export function getItemKinds(projectId: string): Promise<ItemKindsResponse> {
  return call(`${project(projectId)}/item-kinds`, 'POST')
}

/** Where each item can be checked and what it still needs. Items that are not sorted yet are left out. */
export function getItemPlaces(projectId: string): Promise<ItemPlacesResponse> {
  return call(`${project(projectId)}/item-places`)
}

export function postDecision(suggestionId: string, decision: DecisionRequest): Promise<DecisionResponse> {
  return call(`/suggestions/${encodeURIComponent(suggestionId)}/decision`, 'POST', decision)
}

const liveRun = (projectId: string, runId: string): string => `${project(projectId)}/app-runs/${encodeURIComponent(runId)}/live`

/** Whether a running website check waits at a bot check. Asking counts as watching it. */
export function getLiveState(projectId: string, runId: string): Promise<LiveState> {
  return call(liveRun(projectId, runId))
}

/** A picture of a live page as an object URL the caller must revoke; null before there is a page. */
async function fetchPicture(path: string): Promise<LivePicture | null> {
  const token = useStore.getState().authToken
  if (!token) throw new EvidenceApiError(401, NO_SESSION_MESSAGE)
  let res: Response
  try {
    res = await fetch(`${BASE_URL}${path}`, { headers: { Authorization: `Bearer ${token}` } })
  } catch {
    throw new EvidenceApiError(0, NETWORK_MESSAGE)
  }
  if (!res.ok) throw new EvidenceApiError(res.status, await failureMessage(res))
  if (res.status === 204) return null
  const width = Number(res.headers.get('X-Page-Width'))
  const height = Number(res.headers.get('X-Page-Height'))
  if (!(width > 0) || !(height > 0)) throw new EvidenceApiError(res.status, BAD_REPLY_MESSAGE)
  return { url: URL.createObjectURL(await res.blob()), width, height }
}

/** A picture of the run's page as an object URL the caller must revoke; null before the run has a page. */
export function getLivePicture(projectId: string, runId: string): Promise<LivePicture | null> {
  return fetchPicture(`${liveRun(projectId, runId)}/picture`)
}

/** A click on the run's page, in page pixels, while it waits at a check. */
export function sendLiveClick(projectId: string, runId: string, x: number, y: number): Promise<void> {
  return call(`${liveRun(projectId, runId)}/click`, 'POST', { x, y })
}

/** Typed text or one key on the run's page, while it waits at a check. */
export function sendLiveKeys(projectId: string, runId: string, input: { text: string } | { key: LiveKey }): Promise<void> {
  return call(`${liveRun(projectId, runId)}/keys`, 'POST', input)
}

/** A recorded drag, replayed on the run's page with its timing, while it waits at a check. */
export function sendLiveDrag(projectId: string, runId: string, path: LiveDragPoint[]): Promise<void> {
  return call(`${liveRun(projectId, runId)}/drag`, 'POST', { path })
}

const signInWindow = (projectId: string, windowId: string): string => `${project(projectId)}/sign-in-windows/${encodeURIComponent(windowId)}`

/** Opens SafetyAudit's own browser on the app's sign-in page for one test account. */
export function openSignInWindow(projectId: string, accountId: string): Promise<{ windowId: string }> {
  return call(`${project(projectId)}/test-accounts/${encodeURIComponent(accountId)}/sign-in`, 'POST')
}

/** A picture of the sign-in window's page; null before it has one. */
export function getSignInPicture(projectId: string, windowId: string): Promise<LivePicture | null> {
  return fetchPicture(`${signInWindow(projectId, windowId)}/picture`)
}

/** A click on the sign-in window's page, in page pixels. */
export function sendSignInClick(projectId: string, windowId: string, x: number, y: number): Promise<void> {
  return call(`${signInWindow(projectId, windowId)}/click`, 'POST', { x, y })
}

/** Typed text or one key on the sign-in window's page. */
export function sendSignInKeys(projectId: string, windowId: string, input: { text: string } | { key: LiveKey }): Promise<void> {
  return call(`${signInWindow(projectId, windowId)}/keys`, 'POST', input)
}

/** A recorded drag on the sign-in window's page. */
export function sendSignInDrag(projectId: string, windowId: string, path: LiveDragPoint[]): Promise<void> {
  return call(`${signInWindow(projectId, windowId)}/drag`, 'POST', { path })
}

/**
 * Looks whether the account is signed in; only then its sign-in is kept for later runs, and the window closes. That can take
 * some seconds. `keep`: also keeps a sign-in that SafetyAudit can't tell about.
 */
export function signInDone(projectId: string, windowId: string, keep = false): Promise<SignInDoneResponse> {
  return call(`${signInWindow(projectId, windowId)}/done`, 'POST', keep ? { keep } : {})
}

/** Closes the window and saves nothing. Also sent when the page is going away, so it must outlive the page. */
export function signInCancel(projectId: string, windowId: string): Promise<void> {
  return call(signInWindow(projectId, windowId), 'DELETE', undefined, { keepalive: true })
}

/** A short-lived signed link to a captured page or a highlighted quote. */
export async function getScreenshotUrl(kind: ScreenshotKind, id: string): Promise<string> {
  const { url } = await call<{ url: string }>(`/evidence/screenshots/${kind}/${encodeURIComponent(id)}`)
  return url
}

export function getAppSetup(projectId: string): Promise<AppSetupResponse> {
  return call(`${project(projectId)}/app-setup`)
}

export function saveAppSource(projectId: string, appUrl: string, loginDomains: string[]): Promise<{ app: AppSourceView }> {
  return call(`${project(projectId)}/app-source`, 'PUT', { appUrl, loginDomains })
}

export function addTestAccount(projectId: string, input: TestAccountInput): Promise<{ account: TestAccountView }> {
  return call(`${project(projectId)}/test-accounts`, 'POST', input)
}

/** A blank or missing password is left out of the request, so it never wipes the saved one. */
export function updateTestAccount(projectId: string, accountId: string, input: TestAccountInput): Promise<{ account: TestAccountView }> {
  const { password, ...rest } = input
  const body = password ? { ...rest, password } : rest
  return call(`${project(projectId)}/test-accounts/${encodeURIComponent(accountId)}`, 'PATCH', body)
}

export function deleteTestAccount(projectId: string, accountId: string): Promise<void> {
  return call(`${project(projectId)}/test-accounts/${encodeURIComponent(accountId)}`, 'DELETE')
}

/** Looks whether the account's kept sign-in still works. That can take some seconds. */
export function checkConnection(projectId: string, accountId: string): Promise<ConnectionCheckResponse> {
  return call(`${project(projectId)}/test-accounts/${encodeURIComponent(accountId)}/check`, 'POST')
}

export function startAppRun(projectId: string, itemIds: string[]): Promise<RunStartResponse> {
  return call(`${project(projectId)}/app-runs`, 'POST', { itemIds })
}

/** What an audit of the project's whole checklist would cover and cost, and why it can't be started. */
export function getAuditOffer(projectId: string): Promise<AuditOffer> {
  return call(`${project(projectId)}/audit-offer`)
}

/** The same for a project that doesn't exist yet. For head auditors. */
export function getNewProjectOffer(platform: string, items: number): Promise<AuditOffer> {
  return call(`/evidence/audit-offer?${new URLSearchParams({ platform, items: String(items) }).toString()}`)
}

/** `unfinished`: only what the last audit didn't check. */
export function startAudit(projectId: string, scope: RunScope): Promise<RunStartResponse> {
  return call(`${project(projectId)}/audits`, 'POST', { scope })
}

/** Asks an audit to end with the answers it has. */
export async function stopAudit(projectId: string, runId: string): Promise<void> {
  await call(`${project(projectId)}/audits/${encodeURIComponent(runId)}/stop`, 'POST')
}

export function getRunChanges(projectId: string, runId: string): Promise<{ changes: AppChangeView[] }> {
  return call(`${project(projectId)}/evidence-runs/${encodeURIComponent(runId)}/app-changes`)
}

export function getSuggestionSteps(suggestionId: string): Promise<StepsResponse> {
  return call(`/suggestions/${encodeURIComponent(suggestionId)}/steps`)
}

export function getRepoSource(projectId: string): Promise<{ repo: RepoSourceView | null }> {
  return call(`${project(projectId)}/repo-source`)
}

export function saveRepoSource(projectId: string, input: { repoUrl: string; branch: string | null }): Promise<{ repo: RepoSourceView }> {
  return call(`${project(projectId)}/repo-source`, 'PUT', input)
}

export function startRepoRun(projectId: string, itemIds: string[]): Promise<RunStartResponse> {
  return call(`${project(projectId)}/repo-runs`, 'POST', { itemIds })
}

export function getCode(suggestionId: string): Promise<CodeEvidence> {
  return call(`/suggestions/${encodeURIComponent(suggestionId)}/code`)
}
