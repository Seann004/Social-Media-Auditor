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

export type JobView =
  | { jobId: string; status: 'running'; startedAt: string }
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
/** The review reads the checks and their passages and rewrites the ones it changes: shares of the first reply. */
const REVIEW_INPUT_SHARE = 0.3
const REVIEW_OUTPUT_SHARE = 0.35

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
 * A rough cost in US dollars, to the cent: about 4 characters a token, a first reply as long as the input, then the
 * review, which reads about 30% and writes about 35% of that reply.
 */
export function estimateWholeDocumentCost(chars: number, prices: Pick<WholeDocumentInfo, 'inputPerMTok' | 'outputPerMTok'>): number {
  const input = Math.ceil(chars / CHARS_PER_TOKEN) + PROMPT_TOKENS
  const output = Math.min(MAX_OUTPUT_TOKENS, Math.round(input * OUTPUT_SHARE))
  const reviewInput = Math.round(output * REVIEW_INPUT_SHARE) + PROMPT_TOKENS
  const reviewOutput = Math.round(output * REVIEW_OUTPUT_SHARE)
  const usd = ((input + reviewInput) * prices.inputPerMTok + (output + reviewOutput) * prices.outputPerMTok) / 1_000_000
  return Math.round(usd * 100) / 100
}
