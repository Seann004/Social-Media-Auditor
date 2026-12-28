/** Settings for the generator's "Full document" mode: one Claude request for a whole guideline PDF. */

export const WHOLE_DOCUMENT_EFFORT = 'medium' as const
export const WHOLE_DOCUMENT_MAX_TOKENS = 128_000
export const WHOLE_DOCUMENT_TIMEOUT_MS = 30 * 60_000
export const WHOLE_DOCUMENT_MAX_CHARS = 1_500_000
/** Sonnet 5.5 list prices, US dollars per million tokens. */
export const WHOLE_DOCUMENT_PRICES = { inputPerMTok: 2, outputPerMTok: 10 } as const
/** How long a finished job stays readable. */
export const JOB_KEEP_MS = 60 * 60_000

/** What a request cost, in US dollars, rounded to 4 decimals. */
export function costUsd(inputTokens: number, outputTokens: number): number {
  const usd =
    (inputTokens * WHOLE_DOCUMENT_PRICES.inputPerMTok + outputTokens * WHOLE_DOCUMENT_PRICES.outputPerMTok) / 1_000_000
  return Math.round(usd * 10_000) / 10_000
}

/** The review pass: a second request that checks the draft checks against the definition. */
export const REVIEW_EFFORT = 'medium' as const
export const REVIEW_MAX_TOKENS = 64_000
export const REVIEW_TIMEOUT_MS = 15 * 60_000

/** Step one: a request that reads the whole document and lists its requirements. */
export const REQUIREMENTS_EFFORT = 'high' as const
export const REQUIREMENTS_MAX_TOKENS = 64_000
export const REQUIREMENTS_TIMEOUT_MS = 20 * 60_000

/** Step one reads a long guideline in parts of at most this many characters, a few at a time. */
export const PART_MAX_CHARS = 60_000
export const PART_CONCURRENCY = 3

/** The short request that finds a long guideline's top-level sections before it is cut into parts. */
export const SECTIONS_EFFORT = 'low' as const
export const SECTIONS_MAX_TOKENS = 8_000
export const SECTIONS_TIMEOUT_MS = 5 * 60_000

/** The short request that merges requirements listed twice across the parts of one guideline. */
export const MERGE_EFFORT = 'low' as const
export const MERGE_MAX_TOKENS = 16_000
export const MERGE_TIMEOUT_MS = 10 * 60_000
