import { BASE_URL } from '../../lib/db'
import { useStore } from '../../store/useStore'
import type {
  AcceptUpdate, ChecklistDraft, ChecklistVersionList, DraftQuestionEdit, NewDraftQuestion, SavedChecklistVersion, VersionQuestion,
  ChecklistUpdate, GuidelineCheck, GuidelineOverview, GuidelineVersion, KnownSource, Preview, TrackingState, TrackRequest, UploadRequest, VersionComparison,
} from './types'

/** Every failure of the guideline tracking API. `status` is 0 when the server could not be reached. */
export class TrackingApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'TrackingApiError'
    this.status = status
  }
}

const MESSAGE_BY_STATUS: Readonly<Record<number, string>> = {
  401: 'Your session has expired. Sign out and sign in again.',
  403: 'You do not have access to this.',
  404: 'That was not found.',
  413: 'The document is too large.',
  502: 'The server is temporarily unreachable. Try again shortly.',
  503: 'Guideline tracking is temporarily unavailable. Try again shortly.',
}

/** The server's own sentence when it sent one; otherwise a plain message, never the raw reply. */
async function failureMessage(res: Response): Promise<string> {
  try {
    const { error } = (await res.json()) as { error?: unknown }
    if (typeof error === 'string' && error.trim() !== '') return error
  } catch {
    // Not from our server (a proxy's page, say): use the plain message.
  }
  return MESSAGE_BY_STATUS[res.status] ?? (res.status >= 500 ? 'Something went wrong on the server. Try again.' : 'The request failed.')
}

interface Ask {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  json?: unknown
  pdf?: File
  signal?: AbortSignal
}

async function ask(path: string, { method = 'GET', json, pdf, signal }: Ask = {}): Promise<Response> {
  const token = useStore.getState().authToken
  if (!token) throw new TrackingApiError(401, 'You are not signed in. Sign out and sign in again.')
  const type = pdf ? 'application/pdf' : json === undefined ? null : 'application/json'
  let res: Response
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(type ? { 'Content-Type': type } : {}) },
      body: pdf ?? (json === undefined ? undefined : JSON.stringify(json)),
      signal,
    })
  } catch (err) {
    if (signal?.aborted) throw err
    throw new TrackingApiError(0, 'Could not reach the server. Check your connection and try again.')
  }
  if (!res.ok) throw new TrackingApiError(res.status, await failureMessage(res))
  return res
}

export async function call<T>(path: string, options?: Ask): Promise<T> {
  const res = await ask(path, options)
  try {
    return (await res.json()) as T
  } catch {
    if (options?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    throw new TrackingApiError(res.status, 'The server sent a reply that could not be read.')
  }
}

const of = (guidelineId: string) => `/guidelines/${encodeURIComponent(guidelineId)}`
const versionPath = (guidelineId: string, versionId: string) => `${of(guidelineId)}/versions/${encodeURIComponent(versionId)}`

type Changed = { state: TrackingState }
type Checked = Changed & { check: GuidelineCheck }

export const fetchOverview = () => call<GuidelineOverview[]>('/guideline-tracking')
export const fetchKnownSources = () => call<KnownSource[]>('/guideline-tracking/known-sources')
export const fetchTracking = (guidelineId: string, signal?: AbortSignal) => call<TrackingState>(`${of(guidelineId)}/tracking`, { signal })
export const previewAddress = (guidelineId: string, url: string) => call<Preview>(`${of(guidelineId)}/tracking/preview`, { method: 'POST', json: { url } })
export const trackAddress = (guidelineId: string, request: TrackRequest) => call<Checked>(`${of(guidelineId)}/tracking`, { method: 'PUT', json: request })
/** For a guideline that is not in the library yet: it is made once its address is tracked. */
export const previewNewAddress = (name: string, url: string) => call<Preview>('/guideline-tracking/preview', { method: 'POST', json: { name, url } })
export const trackNewGuideline = (name: string, request: TrackRequest) =>
  call<Checked & { guidelineId: string }>('/guideline-tracking/guidelines', { method: 'POST', json: { name, ...request } })
export const stopTracking = (guidelineId: string) => call<Changed>(`${of(guidelineId)}/tracking`, { method: 'DELETE' })
export const dismissPossible = (guidelineId: string) => call<Changed>(`${of(guidelineId)}/tracking/possible`, { method: 'DELETE' })
export const checkNow = (guidelineId: string) => call<Checked>(`${of(guidelineId)}/tracking/check`, { method: 'POST' })

export function uploadVersion(guidelineId: string, { file, label, placement }: UploadRequest) {
  const query = new URLSearchParams({ fileName: file.name, label, placement })
  return call<Changed & { version: GuidelineVersion }>(`${of(guidelineId)}/versions?${query}`, { method: 'POST', pdf: file })
}

export const editVersion = (guidelineId: string, versionId: string, edit: { label?: string; reviewed?: boolean }) =>
  call<Changed>(versionPath(guidelineId, versionId), { method: 'PATCH', json: edit })
export const deleteVersion = (guidelineId: string, versionId: string) => call<Changed>(versionPath(guidelineId, versionId), { method: 'DELETE' })

export const compareVersions = (guidelineId: string, from: string, to: string, signal?: AbortSignal) =>
  call<VersionComparison>(`${of(guidelineId)}/compare?${new URLSearchParams({ from, to })}`, { signal })

/** Asks AI what the changes mean that the fixed rules cannot judge. `problem` says why some are still open; without one, ask again for the rest. */
export const explainChanges = (guidelineId: string, from: string, to: string) =>
  call<VersionComparison & { problem: string | null }>(`${of(guidelineId)}/compare/explain`, { method: 'POST', json: { from, to } })

type Updates = { suggestions: ChecklistUpdate[] }
const updatesPath = (guidelineId: string) => `${of(guidelineId)}/checklist-updates`
export const fetchUpdates = (guidelineId: string, signal?: AbortSignal) => call<Updates>(updatesPath(guidelineId), { signal })
export const suggestUpdates = (guidelineId: string, from: string, to: string) =>
  call<Updates & { found: number; problem: string | null }>(updatesPath(guidelineId), { method: 'POST', json: { from, to } })
export const acceptUpdate = (guidelineId: string, updateId: string, edit: AcceptUpdate) =>
  call<Updates>(`${updatesPath(guidelineId)}/${encodeURIComponent(updateId)}/accept`, { method: 'POST', json: edit })
export const rejectUpdate = (guidelineId: string, updateId: string) =>
  call<Updates>(`${updatesPath(guidelineId)}/${encodeURIComponent(updateId)}/reject`, { method: 'POST' })

export async function fetchVersionFile(guidelineId: string, versionId: string, signal?: AbortSignal): Promise<Uint8Array> {
  const res = await ask(`${versionPath(guidelineId, versionId)}/file`, { signal })
  return new Uint8Array(await res.arrayBuffer())
}

const draftPath = (guidelineId: string) => `${of(guidelineId)}/checklist-draft`
const draftItemPath = (guidelineId: string, itemId: string) => `${draftPath(guidelineId)}/items/${encodeURIComponent(itemId)}`
const checklistVersionPath = (guidelineId: string, versionId: string) => `${of(guidelineId)}/checklist-versions/${encodeURIComponent(versionId)}`

export const fetchChecklistVersions = (guidelineId: string, signal?: AbortSignal) =>
  call<ChecklistVersionList>(`${of(guidelineId)}/checklist-versions`, { signal })
export const fetchChecklistVersionItems = (guidelineId: string, versionId: string, signal?: AbortSignal) =>
  call<{ number: string; items: VersionQuestion[] }>(`${checklistVersionPath(guidelineId, versionId)}/items`, { signal })
export const fetchChecklistDraft = (guidelineId: string, signal?: AbortSignal) => call<ChecklistDraft>(draftPath(guidelineId), { signal })
export const editDraftItem = (guidelineId: string, itemId: string, edit: DraftQuestionEdit) =>
  call<ChecklistDraft>(draftItemPath(guidelineId, itemId), { method: 'PATCH', json: edit })
export const addDraftItem = (guidelineId: string, item: NewDraftQuestion) => call<ChecklistDraft>(`${draftPath(guidelineId)}/items`, { method: 'POST', json: item })
export const removeDraftItem = (guidelineId: string, itemId: string) => call<ChecklistDraft>(draftItemPath(guidelineId, itemId), { method: 'DELETE' })
export const bringBackDraftItem = (guidelineId: string, itemId: string) =>
  call<ChecklistDraft>(`${draftItemPath(guidelineId, itemId)}/back`, { method: 'POST' })
export const discardDraft = (guidelineId: string) => call<ChecklistDraft>(draftPath(guidelineId), { method: 'DELETE' })
export const saveDraft = (guidelineId: string) => call<SavedChecklistVersion>(`${draftPath(guidelineId)}/save`, { method: 'POST' })
export const restoreChecklistVersion = (guidelineId: string, versionId: string) =>
  call<SavedChecklistVersion>(`${checklistVersionPath(guidelineId, versionId)}/restore`, { method: 'POST' })
/** Puts an older version's questions in the draft, unsaved. */
export const editChecklistVersion = (guidelineId: string, versionId: string) =>
  call<ChecklistDraft>(`${checklistVersionPath(guidelineId, versionId)}/edit`, { method: 'POST' })

/** What to show the user for any failure. */
export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : 'Something went wrong. Try again.')
