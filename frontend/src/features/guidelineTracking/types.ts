// Shapes of the guideline tracking API (backend/src/features/guidelineTracking/routes.ts).

export type TrackingMode = 'file' | 'link' | 'page'
export type Frequency = 'daily' | 'weekly' | 'monthly' | 'manual'
export type CheckStatus = 'first_version' | 'new_version' | 'unchanged' | 'failed'
export type ChangeType = 'added' | 'removed' | 'modified' | 'moved'
/** What a change does to the rule. 'different': it asks for something else, neither more nor less. */
export type Direction = 'stricter' | 'looser' | 'same' | 'different'
export type ChangeCounts = Record<ChangeType, number>

export interface GuidelineSource {
  guidelineId: string
  url: string
  mode: TrackingMode
  documentUrl: string | null
  documentLabel: string | null
  frequency: Frequency
  nextCheckAt: string | null
  lastCheckedAt: string | null
  lastStatus: CheckStatus | null
  lastDetail: string | null
}

export interface GuidelineVersion {
  id: string
  guidelineId: string
  versionNo: number
  label: string | null
  /** archive: the Internet Archive's copy of a website that keeps the app out. */
  origin: 'website' | 'upload' | 'archive'
  /** When the Internet Archive copied it. Null for any other origin. */
  archivedAt: string | null
  sourceUrl: string | null
  fileName: string
  pageCount: number
  fileSize: number
  /** Since the version before. Null on the first. */
  changeCounts: ChangeCounts | null
  /** Null on a version found on the website that no admin has looked at yet. */
  reviewedAt: string | null
  /** While the server works out what it means for the checklist. */
  preparing: boolean
  createdBy: string | null
  createdAt: string
}

export interface GuidelineCheck {
  id: string
  trigger: 'manual' | 'schedule'
  status: CheckStatus
  detail: string | null
  versionId: string | null
  checkedAt: string
}

export interface TrackingState {
  source: GuidelineSource | null
  /** Newest first. */
  versions: GuidelineVersion[]
  /** Newest first. */
  checks: GuidelineCheck[]
}

export interface GuidelineOverview {
  guidelineId: string
  versionCount: number
  latestVersionNo: number | null
  latestLabel: string | null
  tracked: boolean
  url: string | null
  frequency: Frequency | null
  nextCheckAt: string | null
  lastStatus: CheckStatus | null
  lastDetail: string | null
  lastCheckedAt: string | null
  unreviewed: boolean
  /** Checklist updates that wait for an admin. */
  pendingUpdates: number
  /** A PDF a check found that may be the next edition, waiting for an admin. */
  possible: PossibleVersion | null
}

/** Its text is only partly like the saved version, so an admin decides. */
export interface PossibleVersion {
  url: string
  label: string
  /** How much of the current version's text it keeps, from 0 to 1. */
  share: number
  foundAt: string
}

/** Where a regulator publishes a guideline this app knows. */
export interface KnownSource {
  guidelineId: string
  title: string
  publisher: string
  url: string
  /** Words its file name is likely to have. */
  words: readonly string[]
  note: string | null
}

export interface DocumentLink {
  url: string
  label: string
  /** The linked page it was found on, one level below the typed address. Absent: on the typed page. */
  foundOn?: { url: string; title: string }
}

/** Both absent when the website itself answered. */
interface FromArchive {
  /** When the Internet Archive made this copy. */
  archivedAt?: string
  /** What kept the app from the website itself. */
  because?: 'refused' | 'unreachable'
}

export type Preview =
  | ({ kind: 'pdf'; url: string; pageCount: number } & FromArchive)
  | ({ kind: 'page'; url: string; title: string; documents: DocumentLink[]; suggestedUrl: string | null; unopened?: number } & FromArchive)
  /** The website keeps the app out, and the Internet Archive has no copy to use. */
  | { kind: 'blocked'; url: string; reason: string }

export interface TrackRequest {
  url: string
  mode: TrackingMode
  documentUrl?: string
  frequency: Frequency
  /** Also tracks a website that keeps the app out, for the reminders. */
  evenIfBlocked?: boolean
}

export interface UploadRequest {
  file: File
  label: string
  placement: 'newest' | 'oldest'
}

export interface ChangePart {
  op: 'same' | 'added' | 'removed'
  text: string
}

/** A box on a page, in fractions of the page's width and height from its top left corner. */
export interface HighlightRect {
  /** From 1. */
  page: number
  x: number
  y: number
  w: number
  h: number
  /** The changed words themselves, as opposed to the sentence around them. */
  strong: boolean
}

export interface ChangeSide {
  /** From 1. */
  page: number
  text: string
  rects: HighlightRect[]
}

/** A spot in one document where words from the other belong, drawn as a thin upright line. */
export interface Caret {
  side: Side
  /** From 1. */
  page: number
  x: number
  y: number
  h: number
}

export interface Meaning {
  direction: Direction
  reason: string
  by: 'rules' | 'ai'
}

export interface Change {
  id: number
  type: ChangeType
  clause: string | null
  parts: ChangePart[]
  before: ChangeSide | null
  after: ChangeSide | null
  /** Null when neither the rules nor AI have judged it. */
  meaning: Meaning | null
  /** Shared by the same edit made elsewhere in the document, such as a renamed term. Null when its place decides what it does. */
  editKey: string | null
  /** Where words only one document has belong in the other. Missing from an older server's answer. */
  carets?: Caret[]
}

/** The same text in both documents: the page (from 0) plus how far down it, so 1.5 is halfway down page 2. */
export interface Anchor {
  before: number
  after: number
}

/** A stretch of one document, from one place to another (see Anchor). */
export interface Span {
  from: number
  to: number
}

/** A stretch of each document, shown side by side so that the text after them starts level. */
export interface AlignedRow {
  before: Span
  after: Span
  /** The change it holds, or null for text both documents share. */
  changeId: number | null
}

/** Where a page's text starts and ends, as fractions of its height. */
export interface TextBox {
  /** From 1. */
  page: number
  top: number
  bottom: number
}

export interface VersionComparison {
  before: GuidelineVersion
  after: GuidelineVersion
  changes: Change[]
  counts: ChangeCounts
  anchors: Anchor[]
  /** How many changes have no meaning yet. */
  unjudged: number
  /** False when AI is not set up on the server. */
  canAsk: boolean
  /** Both documents cut into rows between their lines, in reading order. Missing from an older server's answer. */
  rows?: AlignedRow[]
  /** Per document, where each page's text starts and ends. Missing from an older server's answer. */
  textBoxes?: Record<Side, TextBox[]>
}

export type Severity = 'critical' | 'major' | 'minor'

export interface ChecklistUpdateChange {
  clause: string | null
  before: string | null
  after: string | null
  parts: ChangePart[]
  direction: Direction | null
  reason: string | null
}

/** A change to the library's checklist that a new version of the guideline leads to. An admin decides. */
export interface ChecklistUpdate {
  id: string
  versionId: string
  kind: 'edit' | 'remove' | 'add'
  itemId: string | null
  reference: string | null
  category: string
  severity: Severity
  changes: ChecklistUpdateChange[]
  oldQuestion: string | null
  question: string | null
  oldClauseText: string | null
  clauseText: string | null
  writtenBy: 'rules' | 'ai'
  status: 'pending' | 'accepted' | 'rejected'
  decidedAt: string | null
  createdAt: string
}

/** What the admin wrote in place of the suggestion. */
export interface AcceptUpdate {
  question?: string
  clauseText?: string | null
  category?: string
  severity?: Severity
}

export type Side = 'before' | 'after'

/** Counts of questions against the version before. */
export interface ChecklistChangeCount { added: number; edited: number; removed: number }

/** A saved version of a library guideline's checklist. */
export interface ChecklistVersionSummary {
  id: string
  number: string
  createdAt: string
  /** The name of whoever saved it. */
  createdBy: string | null
  /** The PDF it was made from; `deleted` once that PDF is gone. */
  basedOn: { versionNo: number; label: string | null; deleted: boolean } | null
  /** The number of the version it restores. */
  restoredFrom: string | null
  itemCount: number
  /** Null on the oldest. */
  changes: ChecklistChangeCount | null
}

export interface ChecklistVersionList {
  /** Newest first: the first is the library's checklist today. */
  versions: ChecklistVersionSummary[]
  /** madeFrom: the number of the PDF version the draft's questions come from. */
  draft: { changes: ChecklistChangeCount; updatedAt: string; madeFrom: number | null } | null
  /** The number the next save gets. */
  next: string
}

/** A checklist question as a version keeps it. */
export interface VersionQuestion {
  itemId: string
  itemDescription: string
  category: string
  severity: 'critical' | 'major' | 'minor'
  reference: string | null
  itemName: string | null
  helpText: string | null
  answerOptions: string | null
  verbatimClauseText: string | null
  itemCode: string | null
  rowType: string | null
  evidenceSource: string | null
}

export type DraftStatus = 'same' | 'edited' | 'added'

/** The admins' unsaved changes, laid over the newest version. */
export interface ChecklistDraft {
  current: string | null
  next: string
  items: (VersionQuestion & { status: DraftStatus })[]
  /** In the newest version, not in the draft. */
  removed: VersionQuestion[]
  categories: string[]
  changes: ChecklistChangeCount
  hasChanges: boolean
}

export type DraftQuestionEdit = Partial<Pick<VersionQuestion, 'itemDescription' | 'category' | 'severity' | 'reference'>>
export type NewDraftQuestion = Pick<VersionQuestion, 'itemDescription' | 'category' | 'severity'> & { reference: string | null }
export interface SavedChecklistVersion { saved: { id: string; number: string }; list: ChecklistVersionList }
