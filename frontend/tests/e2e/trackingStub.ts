// A stand-in for the guideline tracking API, on top of coreStub.ts: two versions of one document, what a check finds,
// and an AI update of the checklist. State lives in the closure, so a write changes what the next read returns.
import type { Page, Route } from '@playwright/test'
import { buildPdf, textPage } from '../../../backend/tests/fixtures/simplePdf'
import { GUIDELINE } from './coreStub'

export const ID = GUIDELINE.guidelineId
export const PAGE = { width: 595, height: 842 }
const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} sentence number ${i + 1} says the same in both editions.`)

// The changed line is the fourth on page 3 of the old edition, and on page 4 of the new one, which has a page added.
export const LINE = 3
export const oldPages = [filler(40, 'First'), filler(40, 'Second'), [...filler(LINE, 'Third'), 'Accounts of children must be reviewed.', ...filler(30, 'Last')], filler(40, 'End')]
const newPages = [filler(40, 'First'), ['A new page about location sharing.', ...filler(30, 'Extra')], filler(40, 'Second'), [...filler(LINE, 'Third'), 'Accounts of children must be private.', ...filler(30, 'Last')], filler(40, 'End')]
const pdf = (pages: string[][]) => buildPdf(pages.map((lines) => textPage(lines)))

/** The box of a whole printed line, as the backend reports it: pages from 1. */
const lineBox = (page: number, line: number) => ({ page, x: 72 / PAGE.width, y: (100 + line * 14 - 10) / PAGE.height, w: 190 / PAGE.width, h: 13 / PAGE.height, strong: true })
/** Where each page's text starts and ends. */
const textBoxes = (pages: string[][]) => pages.map((lines, i) => ({ page: i + 1, top: 90 / PAGE.height, bottom: (100 + (lines.length - 1) * 14 + 3) / PAGE.height }))
/** Between a line and the next, where the backend cuts rows: the page from 0 plus how far down it. */
const below = (page: number, line: number) => page + (100 + line * 14 + 3.7) / PAGE.height
const row = (before: [number, number], after: [number, number], changeId: number | null = null) => ({ before: { from: before[0], to: before[1] }, after: { from: after[0], to: after[1] }, changeId })

export const version = (versionNo: number, over: object = {}) => ({
  id: `v${versionNo}`, guidelineId: ID, versionNo, label: null, origin: 'website', archivedAt: null, sourceUrl: 'https://regulator.test/code.pdf', fileName: 'code.pdf',
  pageCount: versionNo === 1 ? 4 : 5, fileSize: 120_000, changeCounts: versionNo === 1 ? null : { added: 1, removed: 0, modified: 1, moved: 0 },
  reviewedAt: versionNo === 1 ? '2026-01-01T00:00:00Z' : null, createdBy: null, createdAt: `2026-0${versionNo}-01T09:00:00Z`, ...over,
})
export const source = {
  guidelineId: ID, url: 'https://regulator.test/guidelines', mode: 'link', documentUrl: 'https://regulator.test/code.pdf', documentLabel: 'The code (PDF)',
  frequency: 'weekly', nextCheckAt: '2027-01-01T00:00:00Z', lastCheckedAt: '2026-02-01T09:00:00Z', lastStatus: 'new_version', lastDetail: 'The document changed. A new version was saved.',
}
export const comparison = {
  before: version(1), after: version(2), inPlace: 0.9, counts: { added: 1, removed: 0, modified: 1, moved: 0 },
  anchors: [{ before: 0.2, after: 0.2 }, { before: 0.9, after: 0.9 }, { before: 1.1, after: 2.1 }, { before: 1.9, after: 2.9 }, { before: 2.1, after: 3.1 }, { before: 3.9, after: 4.9 }],
  changes: [
    {
      id: 1, type: 'added', clause: null, parts: [{ op: 'added', text: 'A new page about location sharing.' }], before: null, after: { page: 2, text: 'A new page about location sharing.', rects: [lineBox(2, 0)] },
      // In the older edition the page would come after the last line of page 1.
      carets: [{ side: 'before', page: 1, x: 340 / PAGE.width, y: (100 + 39 * 14 - 10) / PAGE.height, h: 13 / PAGE.height }],
    },
    {
      id: 2, type: 'modified', clause: '3.1',
      parts: [{ op: 'same', text: 'Accounts of children must be' }, { op: 'removed', text: 'reviewed.' }, { op: 'added', text: 'private.' }],
      before: { page: 3, text: 'Accounts of children must be reviewed.', rects: [lineBox(3, LINE)] },
      after: { page: 4, text: 'Accounts of children must be private.', rects: [lineBox(4, LINE)] },
      carets: [],
    },
  ],
  rows: [
    row([0, 1], [0, 1]),
    row([1, 1], [1, 2], 1), // the page only the newer edition has
    row([1, 2], [2, 3]),
    row([2, below(2, LINE - 1)], [3, below(3, LINE - 1)]),
    row([below(2, LINE - 1), below(2, LINE)], [below(3, LINE - 1), below(3, LINE)], 2), // the reworded line
    row([below(2, LINE), 4], [below(3, LINE), 5]),
  ],
  textBoxes: { before: textBoxes(oldPages), after: textBoxes(newPages) },
}

const notice = { id: 'n1', kind: 'new_version', title: `New version of ${GUIDELINE.guidelineName}`, body: '1 added, 1 reworded.', link: `/guidelines/${ID}/compare?from=v1&to=v2`, readAt: null as string | null, createdAt: '2026-02-01T09:00:00Z' }
const known = { guidelineId: ID, title: 'The online safety code', publisher: 'The Regulator', url: 'https://regulator.test/guidelines', words: ['online safety'], note: null }

const question = (itemId: string, itemDescription: string) => ({
  itemId, itemDescription, category: 'Accounts', severity: 'major', reference: '3.1', itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null,
})
const savedVersion = (id: string, number: string, changes: object | null) =>
  ({ id, number, createdAt: '2026-02-01T09:00:00Z', createdBy: 'Ada Admin', basedOn: { versionNo: 1, label: null, deleted: false }, restoredFrom: null, itemCount: 1, changes })

export interface TrackingSeed {
  /** A check finds this one PDF: the tracked file itself, changed. */
  changedFile?: boolean
  /** An AI update is finished and waits for its review. */
  review?: boolean
  noChecklist?: boolean
  waitingPdfs?: number
  comparison?: object
}

const FOUND = { backShare: 0.6, problem: null, tries: 0, status: 'waiting', foundAt: '2026-02-08T09:00:00Z', readAt: '2026-02-08T09:00:00Z', decidedAt: null }
const FOUND_PDFS = [
  { ...FOUND, id: 'f1', url: 'https://regulator.test/code-2026.pdf', label: 'The code, 2026 edition', share: 0.82, flag: 'likely' },
  { ...FOUND, id: 'f2', url: 'https://regulator.test/leaflet.pdf', label: 'Leaflet for parents', share: 0.3, flag: 'unsure' },
]

const evidence = (id: number, before: string | null, after: string | null) => ({ id, before, after, pageBefore: before && 3, pageAfter: after && 4 })
const QUESTIONS = { a1: question('a1', 'Are accounts of children reviewed?'), a2: question('a2', 'Is there a paper form for complaints?') }
/** A finished update: one question changed, one written, one suggested for removal. */
const reviewJob = (kind: 'update' | 'create' = 'update') => ({
  id: 'u1', kind, status: 'review', reason: null, startedAt: '2026-02-08T09:00:00Z', finishedAt: '2026-02-08T09:06:00Z', costUsd: 0.9 as number | null,
  from: kind === 'update' ? { id: 'v1', versionNo: 1, label: null } : null, to: { id: 'v2', versionNo: 2, label: null }, usage: { a2: { links: 2, audits: 1 } },
  result: {
    questions: [
      ...(kind === 'update' ? [
        { itemId: 'a1', kind: 'changed', was: QUESTIONS.a1, now: question('a1', 'Are accounts of children private?'), reason: 'It asks for private accounts, not only a review.', changes: [evidence(2, 'Accounts of children must be reviewed.', 'Accounts of children must be private.')], decision: 'applied' },
        { itemId: 'a2', kind: 'remove', was: QUESTIONS.a2, now: null, reason: 'The paper form is no longer asked for.', changes: [evidence(3, 'A paper form must be offered.', null)], decision: 'waiting' },
      ] : []),
      { itemId: 'n1', kind: 'new', was: null, now: question('n1', 'Is location sharing off by default?'), reason: 'A new page asks for it.', changes: [evidence(1, null, 'A new page about location sharing.')], decision: 'applied' },
    ],
    outcomes: [{ change: evidence(9, 'the platform', 'the service'), outcome: 'wording', reason: 'Only the name of the service changed.', itemIds: [] as string[] }],
  } as { questions: ReviewedQuestion[]; outcomes: object[] } | null,
})
interface ReviewedQuestion { itemId: string; kind: string; was: ReturnType<typeof question> | null; now: ReturnType<typeof question> | null; decision: string; reason: string; changes: object[] }

/** The draft that belongs to the decisions made so far. */
function reviewDraft(questions: readonly ReviewedQuestion[]) {
  const isOut = (q: ReviewedQuestion) => q.decision === 'removed' || (q.kind === 'new' && q.decision === 'undone')
  const items = questions.filter((q) => !isOut(q)).map((q) => {
    const isApplied = q.decision === 'applied'
    return { ...(isApplied ? q.now! : q.was!), status: !isApplied ? 'same' : q.kind === 'new' ? 'added' : 'edited' }
  })
  const count = (status: string) => items.filter((i) => i.status === status).length
  const removed = questions.filter((q) => q.decision === 'removed').map((q) => q.was!)
  const changes = { added: count('added'), edited: count('edited'), removed: removed.length }
  return { current: '1.0', next: '2.0', items, removed, categories: ['Accounts'], changes, hasChanges: changes.added + changes.edited + changes.removed > 0 }
}

export async function installTrackingStub(page: Page, seed: TrackingSeed = {}) {
  let checklist = { versions: [savedVersion('c10', '1.0', null)], draft: null as object | null, next: '1.1' }
  let draft = { current: '1.0', next: '1.1', items: [{ ...question('a1', 'Are accounts of children reviewed?'), status: 'same' }], removed: [] as object[], categories: ['Accounts'], changes: { added: 0, edited: 0, removed: 0 }, hasChanges: false }
  let notices = [notice]
  let found: object[] = []
  let job: ReturnType<typeof reviewJob> | null = seed.review ? reviewJob() : null
  let looksWhileRunning = 0
  const sent: { at: string; body: unknown }[] = []
  let state = { source, versions: [version(2), version(1)], checks: [{ id: 'c1', trigger: 'schedule', status: 'new_version', detail: source.lastDetail, versionId: 'v2', checkedAt: source.lastCheckedAt }] }
  /** The update is finished: its result waits in the draft. */
  const finish = () => {
    job = { ...reviewJob(job?.kind) }
    draft = reviewDraft(job.result!.questions)
    checklist = { versions: seed.noChecklist ? [] : checklist.versions, draft: { changes: draft.changes, updatedAt: '2026-02-08T09:00:00Z', madeFrom: 1 }, next: draft.next }
  }
  if (seed.noChecklist) checklist = { versions: [], draft: null, next: '1.0' }
  if (seed.review) finish()
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace(/^\/api/, '')
    const at = `${request.method()} ${path}`
    if (at === 'GET /guidelines/items') return json(route, [])
    if (path.startsWith('/notifications')) {
      if (request.method() === 'POST') notices = notices.map((n) => ({ ...n, readAt: '2026-02-02T00:00:00Z' }))
      return json(route, { notifications: notices, unread: notices.filter((n) => n.readAt === null).length })
    }
    const own = [`/guidelines/${ID}/versions`, `/guidelines/${ID}/compare`, `/guidelines/${ID}/found-pdfs`, `/guidelines/${ID}/checklist-update`, `/guidelines/${ID}/checklist-versions`, `/guidelines/${ID}/checklist-draft`]
    if (!path.includes('tracking') && !own.some((start) => path.startsWith(start))) return route.fallback()
    if (request.method() !== 'GET') sent.push({ at, body: request.headers()['content-type']?.includes('json') ? request.postDataJSON() : null })
    if (at === 'GET /guideline-tracking/known-sources') return json(route, [known])
    if (at === `GET /guidelines/${ID}/checklist-versions`) return json(route, checklist)
    if (at === `GET /guidelines/${ID}/checklist-draft`) return json(route, draft)
    if (at === `PATCH /guidelines/${ID}/checklist-draft/items/a1`) {
      const { itemDescription } = request.postDataJSON() as { itemDescription: string }
      draft = { ...draft, items: [{ ...question('a1', itemDescription), status: 'edited' }], changes: { added: 0, edited: 1, removed: 0 }, hasChanges: true }
      return json(route, draft)
    }
    if (at === `POST /guidelines/${ID}/checklist-draft/save` && job?.status === 'review') {
      const changes = draft.changes
      checklist = { versions: [{ ...savedVersion('c20', '2.0', changes), basedOn: { versionNo: 2, label: null, deleted: false } }, ...checklist.versions], draft: null, next: '2.1' }
      draft = { ...draft, current: '2.0', next: '2.1', items: draft.items.map((i) => ({ ...i, status: 'same' })), removed: [], changes: { added: 0, edited: 0, removed: 0 }, hasChanges: false }
      job = { ...job, status: 'saved' }
      return json(route, { saved: { id: 'c20', number: '2.0' }, list: checklist })
    }
    if (at === `POST /guidelines/${ID}/checklist-draft/save`) {
      checklist = { versions: [savedVersion('c11', '1.1', { added: 0, edited: 1, removed: 0 }), ...checklist.versions], draft: null, next: '1.2' }
      draft = { ...draft, current: '1.1', next: '1.2', items: draft.items.map((i) => ({ ...i, status: 'same' })), changes: { added: 0, edited: 0, removed: 0 }, hasChanges: false }
      return json(route, { saved: { id: 'c11', number: '1.1' }, list: checklist })
    }
    if (at === `PATCH /guidelines/${ID}/tracking`) {
      state = { ...state, source: { ...state.source, frequency: (request.postDataJSON() as { frequency: string }).frequency, nextCheckAt: '2027-02-01T00:00:00Z' } }
      return json(route, { state })
    }
    if (at === `POST /guidelines/${ID}/tracking/check`) {
      found = seed.changedFile ? [{ ...FOUND_PDFS[0], label: 'code.pdf', url: source.url }] : FOUND_PDFS
      const check = { id: 'c2', trigger: 'manual', status: 'unchanged', detail: seed.changedFile ? 'A changed file waits for your decision.' : 'No change since the last version. Found new PDFs that wait for your decision.', versionId: 'v2', checkedAt: '2026-02-08T09:00:00Z' }
      state = { ...state, checks: [check, ...state.checks] }
      return json(route, { check, state })
    }
    if (at === `GET /guidelines/${ID}/found-pdfs`) return json(route, { foundPdfs: found })
    const decided = new RegExp(`^POST /guidelines/${ID}/found-pdfs/([^/]+)/(use|dismiss|back)$`).exec(at)
    if (decided) {
      const status = { use: 'used', dismiss: 'dismissed', back: 'waiting' }[decided[2] as 'use' | 'dismiss' | 'back']
      found = found.map((pdf) => ((pdf as { id: string }).id === decided[1] ? { ...pdf, status } : pdf))
      if (status === 'used') state = { ...state, versions: [version(3, { reviewedAt: '2026-02-08T09:00:00Z' }), ...state.versions] }
      return json(route, { foundPdfs: found, state })
    }
    if (at === `POST /guidelines/${ID}/versions`) {
      if (!new URL(request.url()).searchParams.has('anyway')) {
        const error = 'Only 12% of version 2 is in this PDF. It may be another document.'
        return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error, share: 0.12, needsAnyway: true }) })
      }
      const saved = version(3, { origin: 'upload', reviewedAt: '2026-02-08T09:00:00Z' })
      state = { ...state, versions: [saved, ...state.versions] }
      return json(route, { version: saved, state })
    }
    if (at === `GET /guidelines/${ID}/checklist-update`) {
      if (job?.status === 'running') {
        looksWhileRunning += 1
        if (looksWhileRunning > 1) finish()
      }
      return json(route, { update: job })
    }
    if (at === `POST /guidelines/${ID}/checklist-update`) {
      const { kind } = request.postDataJSON() as { kind: 'update' | 'create' }
      job = { ...reviewJob(), kind, status: 'running', result: null }
      return json(route, { update: job })
    }
    const undone = new RegExp(`^POST /guidelines/${ID}/checklist-update/items/([^/]+)/(undo|redo|removal)$`).exec(at)
    if (undone && job?.result) {
      const decision = undone[2] === 'undo' ? 'undone' : undone[2] === 'redo' ? 'applied' : (request.postDataJSON() as { decision: string }).decision === 'remove' ? 'removed' : 'kept'
      job = { ...job, result: { ...job.result, questions: job.result.questions.map((q) => (q.itemId === undone[1] ? { ...q, decision } : q)) } }
      draft = reviewDraft(job.result!.questions)
      return json(route, { update: job, draft })
    }
    if (at === 'GET /guideline-tracking') {
      const unreviewed = state.versions.some((v) => v.reviewedAt === null)
      return json(route, [{ guidelineId: ID, versionCount: 2, latestVersionNo: 2, latestLabel: null, tracked: true, url: source.url, frequency: state.source.frequency, nextCheckAt: state.source.nextCheckAt, lastStatus: 'new_version', lastDetail: source.lastDetail, lastCheckedAt: source.lastCheckedAt, unreviewed, waitingPdfs: seed.waitingPdfs ?? 0 }])
    }
    if (at === `GET /guidelines/${ID}/tracking`) return json(route, state)
    if (at === `GET /guidelines/${ID}/compare`) return json(route, { ...comparison, ...seed.comparison })
    if (at === `GET /guidelines/${ID}/versions/v1/file`) return route.fulfill({ contentType: 'application/pdf', body: pdf(oldPages) })
    if (at === `GET /guidelines/${ID}/versions/v2/file`) return route.fulfill({ contentType: 'application/pdf', body: pdf(newPages) })
    if (at === `PATCH /guidelines/${ID}/versions/v2`) {
      state = { ...state, versions: [version(2, { reviewedAt: '2026-02-02T00:00:00Z' }), version(1)] }
      return json(route, { state })
    }
    return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"unstubbed"}' })
  })
  return { sent }
}
