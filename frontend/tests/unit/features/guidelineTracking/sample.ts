import type { ChecklistUpdate, GuidelineCheck, GuidelineSource, GuidelineVersion, TrackingState, VersionComparison } from '../../../../src/features/guidelineTracking/types'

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
  preparing: false,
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
  unjudged: 1,
  canAsk: true,
  changes: [
    {
      id: 1, type: 'modified', clause: '2.1',
      parts: [{ op: 'same', text: 'Accounts must be' }, { op: 'removed', text: 'reviewed' }, { op: 'added', text: 'private' }, { op: 'same', text: 'by default.' }],
      before: { page: 1, text: 'Accounts must be reviewed by default.', rects: [{ page: 1, x: 0.1, y: 0.2, w: 0.3, h: 0.02, strong: true }] },
      after: { page: 1, text: 'Accounts must be private by default.', rects: [{ page: 1, x: 0.1, y: 0.2, w: 0.3, h: 0.02, strong: true }] },
      meaning: { direction: 'different', reason: 'It asks for private accounts instead of a review.', by: 'ai' },
      editKey: null,
    },
    {
      id: 2, type: 'added', clause: '2.2',
      parts: [{ op: 'added', text: 'Location is off.' }],
      before: null,
      after: { page: 2, text: 'Location is off.', rects: [{ page: 2, x: 0.1, y: 0.5, w: 0.3, h: 0.02, strong: true }] },
      meaning: null,
      editKey: null,
    },
    {
      id: 3, type: 'removed', clause: null,
      parts: [{ op: 'removed', text: 'Keep records for a year.' }],
      before: { page: 2, text: 'Keep records for a year.', rects: [{ page: 2, x: 0.1, y: 0.7, w: 0.3, h: 0.02, strong: true }] },
      after: null,
      meaning: { direction: 'looser', reason: 'A duty was removed.', by: 'rules' },
      editKey: null,
    },
  ],
  ...over,
})

export const update = (over: Partial<ChecklistUpdate> = {}): ChecklistUpdate => ({
  id: 's1', versionId: 'v2', kind: 'edit', itemId: 'i1', reference: '2.1', category: 'Accounts', severity: 'major',
  changes: [{
    clause: '2.1', before: 'Accounts should be private.', after: 'Accounts must be private.',
    parts: [{ op: 'same', text: 'Accounts' }, { op: 'removed', text: 'should' }, { op: 'added', text: 'must' }, { op: 'same', text: 'be private.' }],
    direction: 'stricter', reason: '"should" became "must".',
  }],
  oldQuestion: 'Should accounts be private?', question: 'Are accounts private?', oldClauseText: 'Accounts should be private.', clauseText: 'Accounts must be private.',
  writtenBy: 'ai', status: 'pending', decidedAt: null, createdAt: '2026-02-01T09:00:00Z', ...over,
})
