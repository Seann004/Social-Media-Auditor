import { BASE_URL } from '../../lib/db'
import { useStore } from '../../store/useStore'
import type {
  ChecklistUpdateJob, StartUpdateRequest, BlockedBy, FoundPdf, Frequency,
  ChecklistDraft, ChecklistVersionList, DraftQuestionEdit, NewDraftQuestion, SavedChecklistVersion, VersionQuestion,
  GuidelineCheck, GuidelineOverview, LinkCandidates, GuidelineVersion, KnownSource, Preview, TrackingState, TrackRequest, UploadRequest, VersionComparison,
} from './types'

interface FailureDetails {
  /** What kept the app out of a website. */
  problem?: BlockedBy | null
  /** How much of a saved version is in an uploaded PDF, from 0 to 1. */
  share?: number | null
  /** The upload is only saved when it is sent again with `anyway`. */
  needsAnyway?: boolean
}

/** Every failure of the guideline tracking API. `status` is 0 when the server could not be reached. */
export class TrackingApiError extends Error {
  readonly status: number
  readonly problem: BlockedBy | null
  readonly share: number | null
  readonly needsAnyway: boolean

  constructor(status: number, message: string, { problem = null, share = null, needsAnyway = false }: FailureDetails = {}) {
    super(message)
    this.name = 'TrackingApiError'
    this.status = status
    this.problem = problem
    this.share = share
    this.needsAnyway = needsAnyway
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
async function failureOf(res: Response): Promise<TrackingApiError> {
  try {
    const { error, problem, share, needsAnyway } = (await res.json()) as Record<string, unknown>
    if (typeof error === 'string' && error.trim() !== '') {
      return new TrackingApiError(res.status, error, {
        problem: problem === 'refused' || problem === 'unreachable' ? problem : null,
        share: typeof share === 'number' ? share : null,
        needsAnyway: needsAnyway === true,
      })
    }
  } catch {
    // Not from our server (a proxy's page, say): use the plain message.
  }
  return new TrackingApiError(res.status, MESSAGE_BY_STATUS[res.status] ?? (res.status >= 500 ? 'Something went wrong on the server. Try again.' : 'The request failed.'))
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
  if (!res.ok) throw await failureOf(res)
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
/** Makes a new guideline with the PDF as its version 1. No website is tracked. */
export const createGuidelineFromPdf = (name: string, { file, label }: UploadRequest) =>
  call<Changed & { guidelineId: string; version: GuidelineVersion }>(`/guideline-tracking/guidelines/from-pdf?${new URLSearchParams({ name, fileName: file.name, label })}`, { method: 'POST', pdf: file })
export const setFrequency = (guidelineId: string, frequency: Frequency) => call<Changed>(`${of(guidelineId)}/tracking`, { method: 'PATCH', json: { frequency } })
export const stopTracking = (guidelineId: string) => call<Changed>(`${of(guidelineId)}/tracking`, { method: 'DELETE' })
export const checkNow = (guidelineId: string) => call<Checked>(`${of(guidelineId)}/tracking/check`, { method: 'POST' })

type Found = { foundPdfs: FoundPdf[] }
const foundPath = (guidelineId: string, foundId: string) => `${of(guidelineId)}/found-pdfs/${encodeURIComponent(foundId)}`
export const fetchFoundPdfs = (guidelineId: string, signal?: AbortSignal) => call<Found>(`${of(guidelineId)}/found-pdfs`, { signal })
/** Saves a found PDF as the newest or as the earliest version. */
export const acceptFoundPdf = (guidelineId: string, foundId: string, as: UploadRequest['placement']) =>
  call<Found & Changed>(`${foundPath(guidelineId, foundId)}/use`, { method: 'POST', json: { as } })
export const dismissFoundPdf = (guidelineId: string, foundId: string) => call<Found>(`${foundPath(guidelineId, foundId)}/dismiss`, { method: 'POST' })
export const bringBackFoundPdf = (guidelineId: string, foundId: string) => call<Found>(`${foundPath(guidelineId, foundId)}/back`, { method: 'POST' })

export function uploadVersion(guidelineId: string, { file, label, placement, anyway, madeChecklist }: UploadRequest) {
  const query = new URLSearchParams({ fileName: file.name, label, placement, ...(anyway ? { anyway: 'true' } : {}), ...(madeChecklist ? { madeChecklist: 'true' } : {}) })
  return call<Changed & { version: GuidelineVersion }>(`${of(guidelineId)}/versions?${query}`, { method: 'POST', pdf: file })
}

export const editVersion = (guidelineId: string, versionId: string, edit: { label?: string; reviewed?: boolean }) =>
  call<Changed>(versionPath(guidelineId, versionId), { method: 'PATCH', json: edit })
export const deleteVersion = (guidelineId: string, versionId: string) => call<Changed>(versionPath(guidelineId, versionId), { method: 'DELETE' })

export const compareVersions = (guidelineId: string, from: string, to: string, signal?: AbortSignal) =>
  call<VersionComparison>(`${of(guidelineId)}/compare?${new URLSearchParams({ from, to })}`, { signal })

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
/** Puts an older version's questions in the draft, unsaved. */
export const editChecklistVersion = (guidelineId: string, versionId: string) =>
  call<ChecklistDraft>(`${checklistVersionPath(guidelineId, versionId)}/edit`, { method: 'POST' })

const updatePath = (guidelineId: string) => `${of(guidelineId)}/checklist-update`
/** The newest AI update of the checklist. Null when there never was one. */
export const fetchChecklistUpdate = (guidelineId: string, signal?: AbortSignal) =>
  call<{ update: ChecklistUpdateJob | null }>(updatePath(guidelineId), { signal })
/** Starts it in the background. When one runs already, that one is the answer. */
export const startChecklistUpdate = (guidelineId: string, request: StartUpdateRequest) =>
  call<{ update: ChecklistUpdateJob }>(updatePath(guidelineId), { method: 'POST', json: request })

type Reviewed = { update: ChecklistUpdateJob | null; draft: ChecklistDraft }
/** Puts a question back as it was before the update. */
export const undoUpdateChange = (guidelineId: string, itemId: string) =>
  call<Reviewed>(`${updatePath(guidelineId)}/items/${encodeURIComponent(itemId)}/undo`, { method: 'POST' })
/** Uses an undone change of the update after all. */
export const redoUpdateChange = (guidelineId: string, itemId: string) =>
  call<Reviewed>(`${updatePath(guidelineId)}/items/${encodeURIComponent(itemId)}/redo`, { method: 'POST' })
export const decideRemoval = (guidelineId: string, itemId: string, decision: 'remove' | 'keep') =>
  call<Reviewed>(`${updatePath(guidelineId)}/items/${encodeURIComponent(itemId)}/removal`, { method: 'POST', json: { decision } })

/** An older server, as during a release, does not know this address yet. */
export const isNotThere = (err: unknown): boolean => err instanceof TrackingApiError && err.status === 404

/** What to show the user for any failure. */
export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : 'Something went wrong. Try again.')

export const fetchLinkCandidates = (guidelineId: string, signal?: AbortSignal): Promise<LinkCandidates> =>
  call(`${of(guidelineId)}/tracking/link-candidates`, { signal })

/** Moves this guideline's PDFs and tracking onto a library checklist; this guideline is then deleted. */
export const linkGuideline = (guidelineId: string, into: string): Promise<{ guidelineId: string }> =>
  call(`${of(guidelineId)}/tracking/link`, { method: 'POST', json: { into } })
