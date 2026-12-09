/**
 * The AI token budget of an app run. The run's cap grows with the number of items it checks, up to a ceiling, and each item's
 * check may use only an equal share of what is left, so one item that keeps going cannot leave the later items unchecked.
 */
import { APP_MAX_TOKENS_PER_RUN, APP_STEP_INPUT_TOKENS, APP_STEP_OUTPUT_TOKENS, APP_TOKENS_PER_ITEM } from './config.js'

/** A check ends at its share before asking the AI, so it can pass it by one step: that much is kept back for the judge. */
export const ONE_STEP_TOKENS = APP_STEP_INPUT_TOKENS + APP_STEP_OUTPUT_TOKENS

/** The most an app run checking this many items may use: APP_TOKENS_PER_ITEM each, never over APP_MAX_TOKENS_PER_RUN. */
export function runTokenCap(itemCount: number): number {
  return Math.min(APP_MAX_TOKENS_PER_RUN, Math.max(1, itemCount) * APP_TOKENS_PER_ITEM)
}

export interface ShareInput {
  /** Tokens the run has used so far. */
  used: number
  runCap: number
  /** Items still to check, this one included. */
  itemsLeft: number
  /** Kept back from what is left, so the last step past the share stays under the cap. Defaults to ONE_STEP_TOKENS. */
  reserve?: number
}

/** The meter reading at which this item's check ends (and goes to its judge): its equal share of what is left, less the reserve. */
export function itemTokenLimit({ used, runCap, itemsLeft, reserve = ONE_STEP_TOKENS }: ShareInput): number {
  const left = Math.max(0, runCap - reserve - used)
  return used + Math.floor(left / Math.max(1, itemsLeft))
}
