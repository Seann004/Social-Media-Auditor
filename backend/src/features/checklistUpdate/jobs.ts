import { randomUUID } from 'node:crypto'
import { WholeDocumentError } from '../generator/failure.js'
import type { PdfRef, VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import { tidyCategories, type ChecklistVersions, type Draft } from '../guidelineTracking/checklistVersions.js'
import type { GuidelineVersion } from '../guidelineTracking/repository.js'
import { TrackingError } from '../guidelineTracking/trackingError.js'
import type { PdfText } from '../guidelineTracking/types.js'
import { BEAT_MS, KEEP_WAITS_MS, SILENT_MS } from './config.js'
import { canUndo, isLeft, needsReview, withDecision, withQuestion } from './decide.js'
import { UpdateOpenError, type UpdateKind, type UpdateRepository, type UpdateRow, type UpdateStatus, type Usage } from './repository.js'
import type { Decision, QuestionDecision, UpdateResult } from './types.js'

export interface StartRequest {
  kind: UpdateKind
  /** Only needed when the PDF the checklist was made from is not known, or wrong. */
  fromVersionId?: string
  toVersionId: string
}

/** An update as the website sees it. */
export interface UpdateJob extends Pick<UpdateRow, 'id' | 'kind' | 'status' | 'reason' | 'startedAt' | 'finishedAt' | 'costUsd' | 'result'> {
  from: PdfRef | null
  to: PdfRef
  /** What hangs on each question that is suggested for removal, while the review is open. */
  usage: Record<string, Usage>
}

type Made = { draft: Draft; result: UpdateResult }
interface Work { apiKey: string; signal: AbortSignal; after: PdfText }

export interface UpdateJobsDeps {
  repo: UpdateRepository
  versions: ChecklistVersions
  listPdfs(guidelineId: string): Promise<GuidelineVersion[]>
  textOf(guidelineId: string, versionId: string): Promise<PdfText>
  apiKey(): string
  update(input: Work & Draft & { before: PdfText }): Promise<Made>
  create(input: Work): Promise<Made>
  now?: () => Date
  newId?: () => string
  wait?: (ms: number) => Promise<void>
}

export interface UpdateJobs {
  /** Starts an update in the background. When one runs already, that one is the answer. */
  start(guidelineId: string, request: StartRequest, userId: string | null): Promise<{ job: UpdateJob; started: boolean }>
  latest(guidelineId: string): Promise<UpdateJob | null>
  /** Puts the question back as it was before the update. */
  undo(guidelineId: string, itemId: string, userId: string | null): Promise<void>
  /** Uses an undone change of the update after all. */
  redo(guidelineId: string, itemId: string, userId: string | null): Promise<void>
  decide(guidelineId: string, itemId: string, decision: 'remove' | 'keep', userId: string | null): Promise<void>
  /** The draft of the review was saved or discarded. */
  finishReview(guidelineId: string, how: 'saved' | 'discarded'): Promise<void>
  /** Marks the updates that a stopped server left behind. */
  stopLost(): Promise<void>
  assertEditable(guidelineId: string, what?: 'edit' | 'replace'): Promise<void>
  assertPdfFree(versionId: string): Promise<void>
  /** Stops what runs in this process. */
  stopAll(): void
}

const RUNNING = 'The checklist is being updated with AI. Wait until it is finished.'
const REVIEW_FIRST = 'Finish the review of the checklist update first.'
const UNSAVED = 'Save or discard your changes first.'
const LOST = 'The server restarted while the update ran. Nothing was changed. Start it again.'
const CUT_SHORT = 'The answer of Claude was cut short. Nothing was changed. Start it again.'
const UNKNOWN = 'The update stopped because of an error. Nothing was changed. Start it again.'

function reasonOf(err: unknown): string {
  if (err instanceof WholeDocumentError) return err.reason === 'cut_short' ? CUT_SHORT : err.message
  return err instanceof TrackingError ? err.message : UNKNOWN
}

const logged = (what: string, err: unknown) => console.error(`[checklist-update] ${what}:`, err instanceof Error ? err.message : err)
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref() })

export function createUpdateJobs(deps: UpdateJobsDeps): UpdateJobs {
  const { repo, versions, now = () => new Date(), newId = randomUUID, wait = pause } = deps
  const stamp = () => now().toISOString()
  const silentSince = () => new Date(now().getTime() - SILENT_MS).toISOString()
  const running = new Map<string, () => void>()
  const lines = new Map<string, Promise<unknown>>()

  /** One decision after another: each reads what the last one left. */
  function inLine<T>(guidelineId: string, work: () => Promise<T>): Promise<T> {
    const turn = (lines.get(guidelineId) ?? Promise.resolve()).then(work, work)
    lines.set(guidelineId, turn)
    const done = () => { if (lines.get(guidelineId) === turn) lines.delete(guidelineId) }
    turn.then(done, done)
    return turn
  }

  const close = (row: UpdateRow, status: UpdateStatus, reason: string | null = null) =>
    repo.patch(row.id, { status, reason, finishedAt: stamp() }, row.status)

  /** The newest update as it really stands: a silent one stopped, and a review without its draft is over. */
  async function current(guidelineId: string): Promise<UpdateRow | null> {
    const row = await repo.latest(guidelineId)
    const isSilent = row?.status === 'running' && Date.parse(row.beatAt) < Date.parse(silentSince())
    // What is paid for is finished, not thrown away.
    if (isSilent && row.result) {
      if (running.has(row.id)) return row
      await settlePaid(row, row.result).catch((err: unknown) => {
        if (!(err instanceof TrackingError)) throw err
        return close(row, 'failed', err.message)
      })
    } else if (isSilent) await close(row, 'stopped', LOST)
    else if (row?.status === 'review' && (await versions.list(guidelineId)).draft === null) {
      const made = await versions.madeFromOf(guidelineId)
      await close(row, made !== null && made.id === row.toVersionId ? 'saved' : 'discarded')
    } else return row
    return repo.latest(guidelineId)
  }

  async function shown(row: UpdateRow): Promise<UpdateJob> {
    const pdfs = await deps.listPdfs(row.guidelineId)
    const refOf = (id: string | null, versionNo: number, label: string | null): PdfRef => {
      const pdf = pdfs.find((p) => p.id === id)
      return pdf ? { id: pdf.id, versionNo: pdf.versionNo, label: pdf.label } : { id: null, versionNo, label }
    }
    const removals = row.status === 'review' ? (row.result?.questions ?? []).filter((q) => q.kind === 'remove').map((q) => q.itemId) : []
    const { id, kind, status, reason, startedAt, finishedAt, costUsd, result } = row
    return {
      id, kind, status, reason, startedAt, finishedAt, costUsd, result,
      from: row.fromVersionNo === null ? null : refOf(row.fromVersionId, row.fromVersionNo, row.fromLabel),
      to: refOf(row.toVersionId, row.toVersionNo, row.toLabel),
      usage: removals.length > 0 ? Object.fromEntries(await repo.usageOf(removals)) : {},
    }
  }

  /** The two PDFs, checked against the checklist there is. */
  async function pdfsFor(guidelineId: string, { kind, fromVersionId, toVersionId }: StartRequest): Promise<{ from: GuidelineVersion | null; to: GuidelineVersion }> {
    const pdfs = await deps.listPdfs(guidelineId)
    const find = (id: string) => {
      const pdf = pdfs.find((p) => p.id === id)
      if (!pdf) throw new TrackingError(404, 'This PDF version does not exist. Reload the page.')
      return pdf
    }
    const to = find(toVersionId)
    const hasQuestions = (await versions.currentItems(guidelineId)).length > 0
    if (kind === 'create') {
      if (hasQuestions) throw new TrackingError(409, 'This guideline has a checklist already. Update it instead.')
      return { from: null, to }
    }
    if (!hasQuestions) throw new TrackingError(409, 'This guideline has no checklist yet. Create one first.')
    const fromId = fromVersionId ?? (await versions.madeFromOf(guidelineId))?.id
    if (!fromId) throw new TrackingError(409, 'Choose the PDF that the checklist was made from.')
    const from = find(fromId)
    if (from.id === to.id) throw new TrackingError(400, 'Choose two different PDF versions.')
    return { from, to }
  }

  /** The draft and the reasons, or why there are none. */
  async function make(row: UpdateRow, apiKey: string, signal: AbortSignal): Promise<Made> {
    const { guidelineId } = row
    // The checklist is locked by now: an edit that came in just before is seen here, before anything is paid.
    if (await versions.hasUnsavedChanges(guidelineId)) throw new TrackingError(409, UNSAVED)
    const work = { apiKey, signal, after: await deps.textOf(guidelineId, row.toVersionId!) }
    if (row.kind === 'create') return deps.create(work)
    const [items, categories] = [await versions.currentItems(guidelineId), await versions.currentCategories(guidelineId)]
    return deps.update({ ...work, items, categories, before: await deps.textOf(guidelineId, row.fromVersionId!) })
  }

  /** Tries again after a short database error. A refusal is final. */
  async function insist<T>(work: () => Promise<T>): Promise<T> {
    for (const ms of KEEP_WAITS_MS) {
      try {
        return await work()
      } catch (err) {
        if (err instanceof TrackingError) throw err
        logged('Could not keep a paid update yet', err)
        await wait(ms)
      }
    }
    return work()
  }

  /** The draft as the kept result has it. */
  async function draftFrom(guidelineId: string, { questions }: UpdateResult): Promise<Draft> {
    const items = questions.flatMap((q) => q.now ?? q.was ?? [])
    return { items, categories: tidyCategories(await versions.currentCategories(guidelineId), items) }
  }

  /** Opens the review of a result that is kept already. Can be done again after it failed halfway. */
  async function settlePaid(row: UpdateRow, result: UpdateResult, made?: Draft): Promise<void> {
    if (!needsReview(result)) {
      await repo.patch(row.id, { status: 'nothing_changed', finishedAt: stamp() }, 'running')
      return
    }
    if (!(await versions.isDraftFrom(row.guidelineId, row.toVersionId))) {
      const draft = made ?? await draftFrom(row.guidelineId, result)
      await versions.fillDraft(row.guidelineId, draft, { id: row.toVersionId, versionNo: row.toVersionNo, label: row.toLabel }, row.startedBy)
    }
    await repo.patch(row.id, { status: 'review' }, 'running')
  }

  async function finish(row: UpdateRow, { draft, result }: Made): Promise<void> {
    // Also the last look at whether the update is still wanted.
    if (!(await insist(() => repo.patch(row.id, { result, costUsd: result.costUsd, beatAt: stamp() }, 'running')))) return
    try {
      await insist(() => settlePaid(row, result, draft))
    } catch (err) {
      if (err instanceof TrackingError) throw err
      // The result is kept: the next look at this update finishes it.
      logged(`The paid update of guideline ${row.guidelineId} waits for the database`, err)
    }
  }

  async function run(row: UpdateRow, apiKey: string): Promise<void> {
    const control = new AbortController()
    const beat = async () => {
      try {
        if (!(await repo.patch(row.id, { beatAt: stamp() }, 'running'))) control.abort()
      } catch (err) {
        logged('Could not say that an update still runs', err)
      }
    }
    const timer = setInterval(() => void beat(), BEAT_MS).unref()
    running.set(row.id, () => { clearInterval(timer); control.abort() })
    try {
      await finish(row, await make(row, apiKey, control.signal))
    } catch (err) {
      logged(`The update of guideline ${row.guidelineId} failed`, err)
      await close(row, 'failed', reasonOf(err)).catch((e: unknown) => logged('Could not keep why an update failed', e))
    } finally {
      clearInterval(timer)
      running.delete(row.id)
    }
  }

  async function inReview(guidelineId: string): Promise<UpdateRow & { result: UpdateResult }> {
    const row = await current(guidelineId)
    if (row?.status !== 'review' || !row.result) throw new TrackingError(409, 'This checklist update is not open for review any more. Reload the page.')
    return { ...row, result: row.result }
  }

  /** Changes one question of the draft and notes the decision. When nothing is left of the update, it ends without a new version. */
  async function change(row: UpdateRow & { result: UpdateResult }, question: QuestionDecision, decision: Decision, to: VersionItem | null, userId: string | null): Promise<void> {
    const { guidelineId, result } = row
    const order = result.questions.map((q) => q.itemId)
    await versions.changeDraft(guidelineId, (draft, latest) => withQuestion(draft, latest, question.itemId, to, order), userId)
    const decided = withDecision(result, question.itemId, decision)
    await repo.patch(row.id, { result: decided }, 'review')
    if (decided.questions.some(isLeft)) return
    await close(row, 'nothing_changed')
    // Edits by hand stay, but they are no update to the newer PDF.
    if (await versions.hasUnsavedChanges(guidelineId)) await versions.forgetUpdate(guidelineId)
    else await versions.discard(guidelineId)
  }

  return {
    async start(guidelineId, request, userId) {
      const apiKey = deps.apiKey()
      if (!apiKey) throw new TrackingError(503, 'No Claude key is set on the server.')
      const open = await current(guidelineId)
      if (open?.status === 'running') return { job: await shown(open), started: false }
      if (open?.status === 'review') throw new TrackingError(409, REVIEW_FIRST)
      if (await versions.hasUnsavedChanges(guidelineId)) throw new TrackingError(409, UNSAVED)
      const { from, to } = await pdfsFor(guidelineId, request)
      const at = stamp()
      const row: UpdateRow = {
        id: newId(), guidelineId, kind: request.kind,
        fromVersionId: from?.id ?? null, fromVersionNo: from?.versionNo ?? null, fromLabel: from?.label ?? null,
        toVersionId: to.id, toVersionNo: to.versionNo, toLabel: to.label,
        status: 'running', reason: null, result: null, costUsd: null, startedBy: userId, startedAt: at, beatAt: at, finishedAt: null,
      }
      try {
        await repo.insert(row)
      } catch (err) {
        const other = err instanceof UpdateOpenError ? await current(guidelineId) : null
        if (other?.status === 'running') return { job: await shown(other), started: false }
        throw err instanceof UpdateOpenError ? new TrackingError(409, REVIEW_FIRST) : err
      }
      void run(row, apiKey)
      return { job: await shown(row), started: true }
    },

    async latest(guidelineId) {
      const row = await current(guidelineId)
      return row && shown(row)
    },

    undo: (guidelineId, itemId, userId) => inLine(guidelineId, async () => {
      const row = await inReview(guidelineId)
      const question = row.result.questions.find((q) => q.itemId === itemId && canUndo(q))
      if (!question) throw new TrackingError(404, 'There is no change to undo for this question. Reload the page.')
      await change(row, question, 'undone', question.was, userId)
    }),

    redo: (guidelineId, itemId, userId) => inLine(guidelineId, async () => {
      const row = await inReview(guidelineId)
      const question = row.result.questions.find((q) => q.itemId === itemId && q.decision === 'undone')
      if (!question) throw new TrackingError(404, 'This change was not undone. Reload the page.')
      await change(row, question, 'applied', question.now, userId)
    }),

    decide: (guidelineId, itemId, decision, userId) => inLine(guidelineId, async () => {
      const row = await inReview(guidelineId)
      const question = row.result.questions.find((q) => q.itemId === itemId && q.kind === 'remove')
      if (!question) throw new TrackingError(404, 'This question is not suggested for removal. Reload the page.')
      if (decision === 'remove') return change(row, question, 'removed', null, userId)
      // A question that is still there may have been edited by hand: it stays as it is.
      const inDraft = (await versions.currentItems(guidelineId)).find((i) => i.itemId === itemId)
      await change(row, question, 'kept', inDraft ?? question.was, userId)
    }),

    async finishReview(guidelineId, how) {
      try {
        const row = await repo.latest(guidelineId)
        const hadNothing = how === 'discarded' && !row?.result?.questions.some(isLeft)
        if (row?.status === 'review') await close(row, hadNothing ? 'nothing_changed' : how)
      } catch (err) {
        // The checklist is saved or discarded already; the next look at the update finds that out.
        logged('Could not close a review', err)
      }
    },

    async stopLost() {
      await repo.stopSilent(silentSince(), { status: 'stopped', reason: LOST, finishedAt: stamp() })
    },

    async assertEditable(guidelineId, what = 'edit') {
      const row = await current(guidelineId)
      if (row?.status === 'running') throw new TrackingError(409, RUNNING)
      if (row?.status === 'review' && what === 'replace') throw new TrackingError(409, REVIEW_FIRST)
    },

    async assertPdfFree(versionId) {
      if (await repo.isPdfInUse(versionId)) throw new TrackingError(409, 'A checklist update uses this PDF. Finish it first.')
    },

    stopAll() {
      for (const stop of running.values()) stop()
    },
  }
}
