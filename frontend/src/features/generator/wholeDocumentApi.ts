/** Calls for the generator's "Full document" mode: one Claude request for a whole PDF, run as a server job. */
import { request } from '../../lib/db'

export type Severity = 'critical' | 'major' | 'minor'
export type Level = 'requirement' | 'recommendation'

export interface GeneratedItem {
  id: string
  category: string
  text: string
  severity: Severity
  reference: string
  helpText: string
  verbatimClauseText: string
  itemName: string
  itemCode: string
  evidenceSource: 'product' | 'documents' | null
  answerOptions: string
  quoteFound: boolean
  /** A list check names the parts one thing must contain; a single check asks one thing. */
  checkKind: 'list' | 'single'
  level: Level
  /** Whether failing this check could directly harm a child. */
  directHarm: boolean
}

/** Flags worked out by the server on every run, to look at before saving (not verdicts). Ids are result item ids. */
export interface QualityReport {
  quotes: { found: number; total: number }
  /** Single checks whose question may ask about several things. */
  severalThings: string[]
  /** Pairs of questions that are nearly the same. */
  repeats: { first: string; second: string }[]
  /** Groups of 3 or more checks that each quote one bullet of the same list. */
  splitLists: string[][]
  /** How many categories there are, and the names of those with only one item. */
  categories: { total: number; oneItem: string[] }
  severity: Record<Severity, number>
  /** Which requirements the first step found got a check. Missing from results made before two-step extraction. */
  requirements?: RequirementCoverage
}

export interface RequirementCoverage {
  found: number
  withCheck: number
  without: { id: string; statement: string }[]
  several: string[]
}

export interface WholeDocumentResult {
  model: string
  items: GeneratedItem[]
  categories: string[]
  quotesNotFound: number
  droppedItems: number
  inputTokens: number
  outputTokens: number
  costUsd: number
  /** The model that wrote the reply; differs from `model` when a fallback answered. Missing from older servers. */
  answeredBy?: string
  /** Missing from older servers. */
  quality?: QualityReport
  /** What the review pass changed, or why it did not run. Missing from older servers. */
  review?: ReviewSummary
}

/** The review pass: a second request that checks the draft against the definition, or the reason it did not run. */
export type ReviewSummary =
  | {
      status: 'reviewed'
      answeredBy: string | null
      checked: number
      split: number
      splitInto: number
      severitiesChanged: number
      ignored: number
    }
  | { status: 'not_reviewed'; reason: FailureReason }

export type FailureReason = 'credit' | 'rate' | 'declined' | 'cut_short' | 'unreadable' | 'failed'

export type RunStep = 'sections' | 'reading' | 'merging' | 'writing' | 'reviewing'

/** Where a running job is, as the server reports it. "sections" and "merging" happen only when inParts. */
export interface RunProgress {
  step: RunStep
  stepStartedAt: string
  partsDone: number
  partsTotal: number
  inParts: boolean
}

export type JobView =
  | { jobId: string; status: 'running'; startedAt: string; progress?: RunProgress }
  | { jobId: string; status: 'done'; startedAt: string; finishedAt: string; result: WholeDocumentResult }
  | { jobId: string; status: 'failed'; startedAt: string; finishedAt: string; reason: FailureReason; message: string }

export interface WholeDocumentInfo {
  available: boolean
  model: string
  inputPerMTok: number
  outputPerMTok: number
  maxChars: number
}

const PROMPT_TOKENS = 1500
const MAX_OUTPUT_TOKENS = 128_000
const CHARS_PER_TOKEN = 4
const OUTPUT_SHARE = 1
/** Step one reads the document and writes a short list of its requirements: a share of the document's tokens. */
const REQUIREMENTS_SHARE = 0.25
/** The review reads the checks and their passages and rewrites the ones it changes: shares of the checks reply. */
const REVIEW_INPUT_SHARE = 0.3
const REVIEW_OUTPUT_SHARE = 0.35
/** Step one reads a longer document in parts of this many characters, after a short request that finds its sections. */
const PART_MAX_CHARS = 60_000
const SECTIONS_OUTPUT_TOKENS = 1000
/** The merge request reads the list's ids and statements (about 40% of the list) and writes a few groups. */
const MERGE_INPUT_SHARE = 0.4
const MERGE_OUTPUT_TOKENS = 1000

export function getWholeDocumentInfo(): Promise<WholeDocumentInfo> {
  return request<WholeDocumentInfo>('/generator/whole-document/info')
}

export function startWholeDocument(text: string, platform?: string): Promise<{ jobId: string; alreadyRunning?: boolean }> {
  return request('/generator/whole-document', { method: 'POST', body: JSON.stringify({ text, platform }) })
}

export function getWholeDocumentJob(jobId: string): Promise<JobView> {
  return request<JobView>(`/generator/whole-document/${encodeURIComponent(jobId)}`)
}

/**
 * A rough cost in US dollars, to the cent, at about 4 characters a token: step one reads the document and writes a
 * list a quarter as long; step two reads that list and writes checks as long as the document; then the review reads
 * about 30% and writes about 35% of the checks. A document over one part adds the sections request (it reads the
 * whole document and writes a short list), the instructions sent with each further part, and the merge request.
 */
export function estimateWholeDocumentCost(chars: number, prices: Pick<WholeDocumentInfo, 'inputPerMTok' | 'outputPerMTok'>): number {
  const documentTokens = Math.ceil(chars / CHARS_PER_TOKEN) + PROMPT_TOKENS
  const listTokens = Math.round(documentTokens * REQUIREMENTS_SHARE)
  const checksTokens = Math.min(MAX_OUTPUT_TOKENS, Math.round(documentTokens * OUTPUT_SHARE))
  const checksInput = listTokens + PROMPT_TOKENS
  const reviewInput = Math.round(checksTokens * REVIEW_INPUT_SHARE) + PROMPT_TOKENS
  const reviewOutput = Math.round(checksTokens * REVIEW_OUTPUT_SHARE)
  const parts = Math.max(1, Math.ceil(chars / PART_MAX_CHARS))
  const sectionsInput = parts > 1 ? documentTokens : 0
  const sectionsOutput = parts > 1 ? SECTIONS_OUTPUT_TOKENS : 0
  const mergeInput = parts > 1 ? Math.round(listTokens * MERGE_INPUT_SHARE) + PROMPT_TOKENS : 0
  const mergeOutput = parts > 1 ? MERGE_OUTPUT_TOKENS : 0
  const input = documentTokens + (parts - 1) * PROMPT_TOKENS + sectionsInput + mergeInput + checksInput + reviewInput
  const output = listTokens + checksTokens + reviewOutput + sectionsOutput + mergeOutput
  const usd = (input * prices.inputPerMTok + output * prices.outputPerMTok) / 1_000_000
  return Math.round(usd * 100) / 100
}
