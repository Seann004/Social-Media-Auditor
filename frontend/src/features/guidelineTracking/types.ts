// Shapes of the guideline tracking API (backend/src/features/guidelineTracking/routes.ts).

export type TrackingMode = 'file' | 'link' | 'page'
export type Frequency = 'daily' | 'weekly' | 'monthly' | 'manual'
export type CheckStatus = 'first_version' | 'new_version' | 'unchanged' | 'failed'
export type ChangeType = 'added' | 'removed' | 'modified' | 'moved'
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
  /** PDFs that checks found on the website and that wait for an admin. */
  waitingPdfs: number
}

/** A PDF that the tracked page links to, besides the one that is followed. */
export interface FoundPdf {
  id: string
  url: string
  label: string
  /** How much of the most alike saved version is in it, from 0 to 1. Null while unread. */
  share: number | null
  /** How much of it is in that version. */
  backShare: number | null
  /** What it seems to be. Null while unread. */
  flag: 'likely' | 'older' | 'part' | 'unsure' | 'different' | null
  /** Why it could not be read. */
  problem: string | null
  tries: number
  /** seen_before: it was on the page before the app listed what it finds. used: its text is a saved version. */
  status: 'waiting' | 'dismissed' | 'used' | 'seen_before'
  foundAt: string
  readAt: string | null
  decidedAt: string | null
  /** At the address that is tracked. Older servers do not say. */
  isFollowed?: boolean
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

/** What kept the app out of a website. */
export type BlockedBy = 'refused' | 'unreachable'

/** Both absent when the website itself answered. */
interface FromArchive {
  /** When the Internet Archive made this copy. */
  archivedAt?: string
  /** What kept the app from the website itself. */
  because?: BlockedBy
}

export type Preview =
  | ({ kind: 'pdf'; url: string; pageCount: number } & FromArchive)
  | ({ kind: 'page'; url: string; title: string; documents: DocumentLink[]; suggestedUrl: string | null; unopened?: number } & FromArchive)
  /** The website keeps the app out, and the Internet Archive has no fresh copy. It cannot be tracked. */
  | { kind: 'blocked'; url: string; problem: BlockedBy; reason: string }

export interface TrackRequest {
  url: string
  mode: TrackingMode
  documentUrl?: string
  frequency: Frequency
}

export interface UploadRequest {
  file: File
  label: string
  placement: 'newest' | 'oldest'
  /** Saves it also when it seems to be another document. */
  anyway?: boolean
  /** The current checklist was made from this PDF. */
  madeChecklist?: boolean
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
  /** Which changed bit of its sentence this is: the boxes and gap mark with the same number, on either side, belong together. Missing from an older server's answer. */
  part?: number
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
  /** The changed bit that is missing here (see HighlightRect). */
  part?: number
}

/** A change pointed at or picked, and the one changed bit of it, or null for all of it. */
export interface PointedAt {
  changeId: number
  part: number | null
}

export interface Change {
  id: number
  type: ChangeType
  clause: string | null
  parts: ChangePart[]
  before: ChangeSide | null
  after: ChangeSide | null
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
  /** How much of the older text still stands in the same order, from 0 to 1. Missing from an older server's answer. */
  inPlace?: number
  /** Both documents cut into rows between their lines, in reading order. Missing from an older server's answer. */
  rows?: AlignedRow[]
  /** Per document, where each page's text starts and ends. Missing from an older server's answer. */
  textBoxes?: Record<Side, TextBox[]>
}

export type Severity = 'critical' | 'major' | 'minor'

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

/** What changed in the guideline, as shown for a reason. */
export interface EvidenceChange {
  id: number
  before: string | null
  after: string | null
  pageBefore: number | null
  pageAfter: number | null
}

/** clause_updated: the same clause under another number or on another page. */
export type QuestionKind = 'same' | 'clause_updated' | 'changed' | 'new' | 'remove'

/** What an AI update did with one question, and why. */
export interface QuestionDecision {
  itemId: string
  kind: QuestionKind
  /** The question before. Null for a new one. */
  was: VersionQuestion | null
  /** The question as the update left it. Null for a suggested removal. */
  now: VersionQuestion | null
  reason: string | null
  changes: EvidenceChange[]
  /** waiting, removed and kept: a suggested removal before and after an admin decided. */
  decision: 'applied' | 'undone' | 'waiting' | 'removed' | 'kept'
  /** Claude gave no clear answer: it stayed as it was, but nobody checked it. */
  notJudged?: boolean
}

/** What became of a guideline change. */
export interface ChangeOutcome {
  change: EvidenceChange
  outcome: 'wording' | 'not_a_rule' | 'covered' | 'changes_question' | 'new_requirement' | 'not_judged'
  reason: string | null
  /** The questions it is about. */
  itemIds: string[]
}

export type UpdateKind = 'update' | 'create'

/** A PDF as it was when the update ran. The id is null once it is deleted. */
export interface UpdatePdf { id: string | null; versionNo: number; label: string | null }

/** An AI update of the checklist. */
export interface ChecklistUpdateJob {
  id: string
  kind: UpdateKind
  status: 'running' | 'review' | 'saved' | 'discarded' | 'nothing_changed' | 'failed' | 'stopped'
  /** Why it failed or stopped. */
  reason: string | null
  startedAt: string
  finishedAt: string | null
  costUsd: number | null
  /** Only for admins, once it is finished. */
  result: { questions: QuestionDecision[]; outcomes: ChangeOutcome[] } | null
  /** Null when the checklist was created, not updated. */
  from: UpdatePdf | null
  to: UpdatePdf
  /** What hangs on each question that is suggested for removal. */
  usage: Record<string, { links: number; audits: number }>
}

export interface StartUpdateRequest { kind: UpdateKind; fromVersionId?: string; toVersionId: string }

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

/** A library checklist a guideline without questions can be linked to. */
export interface LinkCandidate {
  guidelineId: string
  guidelineName: string
  questionCount: number
  /** This guideline's version numbers whose PDF the candidate has too. */
  samePdfs: number[]
}

export interface LinkCandidates {
  /** Why this guideline cannot be linked right now. */
  blocked: string | null
  candidates: LinkCandidate[]
}
