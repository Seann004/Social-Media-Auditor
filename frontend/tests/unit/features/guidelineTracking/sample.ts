import type { ChecklistUpdateJob, EvidenceChange, FoundPdf, GuidelineCheck, GuidelineSource, GuidelineVersion, QuestionDecision, QuestionKind, TrackingState, VersionComparison, VersionQuestion } from '../../../../src/features/guidelineTracking/types'

export const version = (versionNo: number, over: Partial<GuidelineVersion> = {}): GuidelineVersion => ({
  id: `v${versionNo}`,
  guidelineId: 'G1',
  versionNo,
  label: null,
  origin: 'website',
  archivedAt: null,
  sourceUrl: 'https://regulator.test/code.pdf',
  fileName: 'code.pdf',
  pageCount: 12,
  fileSize: 340_000,
  changeCounts: versionNo === 1 ? null : { added: 2, removed: 0, modified: 1, moved: 0 },
  reviewedAt: '2026-01-02T00:00:00Z',
  createdBy: null,
  createdAt: `2026-0${versionNo}-01T09:00:00Z`,
  ...over,
})

export const source = (over: Partial<GuidelineSource> = {}): GuidelineSource => ({
  guidelineId: 'G1',
  url: 'https://regulator.test/guidelines',
  mode: 'link',
  documentUrl: 'https://regulator.test/code.pdf',
  documentLabel: 'The code (PDF)',
  frequency: 'weekly',
  nextCheckAt: '2026-03-08T09:00:00Z',
  lastCheckedAt: '2026-03-01T09:00:00Z',
  lastStatus: 'unchanged',
  lastDetail: 'No change since the last version.',
  ...over,
})

export const check = (over: Partial<GuidelineCheck> = {}): GuidelineCheck => ({
  id: 'c1',
  trigger: 'manual',
  status: 'unchanged',
  detail: 'No change since the last version.',
  versionId: 'v2',
  checkedAt: '2026-03-01T09:00:00Z',
  ...over,
})

export const state = (over: Partial<TrackingState> = {}): TrackingState => ({
  source: source(),
  versions: [version(2), version(1)],
  checks: [check()],
  ...over,
})

export const EMPTY: TrackingState = { source: null, versions: [], checks: [] }

export const comparison = (over: Partial<VersionComparison> = {}): VersionComparison => ({
  before: version(1),
  after: version(2),
  counts: { added: 1, removed: 1, modified: 1, moved: 0 },
  anchors: [],
  inPlace: 0.9,
  changes: [
    {
      id: 1, type: 'modified', clause: '2.1',
      parts: [{ op: 'same', text: 'Accounts must be' }, { op: 'removed', text: 'reviewed' }, { op: 'added', text: 'private' }, { op: 'same', text: 'by default.' }],
      before: { page: 1, text: 'Accounts must be reviewed by default.', rects: [{ page: 1, x: 0.1, y: 0.2, w: 0.3, h: 0.02, strong: true }] },
      after: { page: 1, text: 'Accounts must be private by default.', rects: [{ page: 1, x: 0.1, y: 0.2, w: 0.3, h: 0.02, strong: true }] },
    },
    {
      id: 2, type: 'added', clause: '2.2',
      parts: [{ op: 'added', text: 'Location is off.' }],
      before: null,
      after: { page: 2, text: 'Location is off.', rects: [{ page: 2, x: 0.1, y: 0.5, w: 0.3, h: 0.02, strong: true }] },
    },
    {
      id: 3, type: 'removed', clause: null,
      parts: [{ op: 'removed', text: 'Keep records for a year.' }],
      before: { page: 2, text: 'Keep records for a year.', rects: [{ page: 2, x: 0.1, y: 0.7, w: 0.3, h: 0.02, strong: true }] },
      after: null,
    },
  ],
  ...over,
})

export const foundPdf = (id: string, over: Partial<FoundPdf> = {}): FoundPdf => ({
  id, url: `https://regulator.test/${id}.pdf`, label: `PDF ${id}`, share: 0.6, backShare: 0.6, flag: 'likely', problem: null, tries: 0,
  status: 'waiting', foundAt: '2026-03-01T09:00:00Z', readAt: '2026-03-01T09:00:00Z', decidedAt: null, ...over,
})

export const updateJob = (over: Partial<ChecklistUpdateJob> = {}): ChecklistUpdateJob => ({
  id: 'u1', kind: 'update', status: 'running', reason: null, startedAt: '2026-12-28T09:00:00Z', finishedAt: null, costUsd: null, result: null,
  from: { id: 'v1', versionNo: 1, label: null }, to: { id: 'v2', versionNo: 2, label: null }, usage: {}, ...over,
})

export const question = (itemId: string, itemDescription: string, over: Partial<VersionQuestion> = {}): VersionQuestion => ({
  itemId, itemDescription, category: 'Age', severity: 'major', reference: null, itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null, ...over,
})

export const evidence = (id: number, over: Partial<EvidenceChange> = {}): EvidenceChange =>
  ({ id, before: `Old text ${id}`, after: `New text ${id}`, pageBefore: 14, pageAfter: 17, ...over })

export const decision = (itemId: string, kind: QuestionKind, over: Partial<QuestionDecision> = {}): QuestionDecision =>
  ({ itemId, kind, was: question(itemId, `${itemId}?`), now: question(itemId, `${itemId}?`), reason: null, changes: [], decision: 'applied', ...over })
