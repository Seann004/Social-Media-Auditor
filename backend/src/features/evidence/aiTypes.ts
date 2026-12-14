import type { AiFeature } from '../../lib/aiUsage.js'

/** The one JSON call every audit AI step makes, whichever AI answers it (Claude or Groq). */
export interface AiJsonOptions {
  apiKey: string
  model: string
  system: string
  user: string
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
}
