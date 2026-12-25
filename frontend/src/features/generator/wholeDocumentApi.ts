/** Calls for the generator's "Full document" mode: one Claude request for a whole PDF, run as a server job. */
import { request } from '../../lib/db'

export type Severity = 'critical' | 'major' | 'minor'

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
}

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

export function getWholeDocumentInfo(): Promise<WholeDocumentInfo> {
  return request<WholeDocumentInfo>('/generator/whole-document/info')
}

export function startWholeDocument(text: string, platform: string): Promise<{ jobId: string; alreadyRunning?: boolean }> {
  return request('/generator/whole-document', { method: 'POST', body: JSON.stringify({ text, platform }) })
}

export function getWholeDocumentJob(jobId: string): Promise<JobView> {
  return request<JobView>(`/generator/whole-document/${encodeURIComponent(jobId)}`)
}

/** A rough cost in US dollars, to the cent: about 4 characters a token, and a reply about half the length of the input. */
export function estimateWholeDocumentCost(chars: number, prices: Pick<WholeDocumentInfo, 'inputPerMTok' | 'outputPerMTok'>): number {
  const input = Math.ceil(chars / CHARS_PER_TOKEN) + PROMPT_TOKENS
  const output = Math.min(MAX_OUTPUT_TOKENS, Math.round(input * OUTPUT_SHARE))
  const usd = (input * prices.inputPerMTok + output * prices.outputPerMTok) / 1_000_000
  return Math.round(usd * 100) / 100
}
