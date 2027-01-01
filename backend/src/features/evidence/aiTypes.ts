import type { AiFeature } from '../../lib/aiUsage.js'

/** One piece of a message. `cache`: text that later calls send again word for word, which then costs a tenth: for 5 minutes, or for an hour. Hour-long text comes first. */
export type AiPart = { type: 'text'; text: string; cache?: true | 'hour' } | { type: 'image'; mediaType: 'image/png' | 'image/jpeg'; data: string }

/** The one JSON call every audit AI step makes, whichever AI answers it (Claude or Groq). */
export interface AiJsonOptions {
  apiKey: string
  model: string
  system: string
  /** Pieces are sent in their order. Only Claude reads pictures. */
  user: string | readonly AiPart[]
  maxTokens: number
  /** Ends the call, and any wait for a retry, when it aborts. */
  signal?: AbortSignal
  /** What the tokens are counted under. The audit when left out. */
  feature?: AiFeature
}

export interface AiJsonResult {
  /** The parsed JSON reply, or null when the reply was not JSON. */
  content: unknown | null
  tokens: number
  /** The tokens at what they cost: reused text at a tenth, text stored for reuse at one and a quarter, or at twice for an hour. Missing when all cost the same. */
  costTokens?: number
}
