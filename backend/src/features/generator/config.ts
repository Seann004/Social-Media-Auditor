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
