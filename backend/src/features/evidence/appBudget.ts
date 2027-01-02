/**
 * The AI token budget of an app run. The run's cap grows with the number of items it checks, up to a ceiling, and each item's
 * check may use only an equal share of what is left, so one item that keeps going cannot leave the later items unchecked.
 */
import {
  APP_JUDGE_TOKENS,
  APP_RUN_ITEM_USD,
  APP_RUN_MAX_USD,
  APP_RUN_READ_USD,
  APP_STEP_INPUT_TOKENS,
  APP_STEP_WRITTEN_TOKENS,
  AUDIT_ITEMS_PER_VISIT,
  AUDIT_MAX_USD,
  AUDIT_READ_USD,
  AUDIT_VISIT_TOKENS,
  AUDIT_VISIT_USD,
  OUTPUT_RATE,
  USD_PER_1000_TOKENS,
} from './config.js'

/** A check ends at its share before asking the AI, so it can pass it by one step: that much is kept back for the judge. */
export const ONE_STEP_TOKENS = APP_STEP_INPUT_TOKENS + APP_STEP_WRITTEN_TOKENS * OUTPUT_RATE

/** The most an app run checking this many items may cost, in US dollars. */
export function runCostCap(itemCount: number): number {
  return Math.min(APP_RUN_MAX_USD, APP_RUN_READ_USD + Math.max(1, itemCount) * APP_RUN_ITEM_USD)
}

const tokensFor = (usd: number): number => Math.floor((usd * 1_000) / USD_PER_1000_TOKENS)

/** The tokens such a run may use. */
export const runTokenCap = (itemCount: number): number => tokensFor(runCostCap(itemCount))

export interface ShareInput {
  /** Tokens the run has used so far. */
  used: number
  runCap: number
  /** Items still to check, this one included. */
  itemsLeft: number
  /** Kept back from what is left, so the last step past the share stays under the cap. Defaults to ONE_STEP_TOKENS. */
  reserve?: number
  /** Kept back for each item left (this one included), for its judge after its check. Defaults to APP_JUDGE_TOKENS. */
  judgeReserve?: number
}

/** The meter reading at which this item's check ends (and goes to its judge): its equal share of what is left, less the reserves. */
export function itemTokenLimit({ used, runCap, itemsLeft, reserve = ONE_STEP_TOKENS, judgeReserve = APP_JUDGE_TOKENS }: ShareInput): number {
  const items = Math.max(1, itemsLeft)
  const left = Math.max(0, runCap - reserve - items * judgeReserve - used)
  return used + Math.floor(left / items)
}

/** Fewer steps than this seldom reach the place where an item shows. */
export const MIN_LOOK_TOKENS = 5 * ONE_STEP_TOKENS

/** For how many of the items left there is enough to look in the app and judge what that shows. */
export function looksWithin({ used, runCap, itemsLeft, reserve = ONE_STEP_TOKENS, judgeReserve = APP_JUDGE_TOKENS }: ShareInput): number {
  return Math.max(0, Math.min(itemsLeft, Math.floor((runCap - reserve - used) / (judgeReserve + MIN_LOOK_TOKENS))))
}

/** The meter reading at which a visit of an audit ends: each visit gets the same, and near the cap only what leaves its judge room. */
export function visitTokenLimit({ used, cap }: { used: number; cap: number }): number {
  return Math.min(used + AUDIT_VISIT_TOKENS, cap - ONE_STEP_TOKENS - APP_JUDGE_TOKENS)
}

/** What one audit of a whole checklist may cost, in US dollars: EVIDENCE_AUDIT_MAX_USD where that is a positive number. */
export function auditMaxUsd(env: Record<string, string | undefined> = process.env): number {
  const text = (env.EVIDENCE_AUDIT_MAX_USD ?? '').trim()
  const set = text === '' ? Number.NaN : Number(text)
  return Number.isFinite(set) && set > 0 ? set : AUDIT_MAX_USD
}

/** The tokens such an audit may use. */
export function auditTokenCap(env: Record<string, string | undefined> = process.env): number {
  return tokensFor(auditMaxUsd(env))
}

export type AiProvider = 'claude' | 'groq'

export interface AuditEstimate {
  low: number
  high: number
}

/** About what an audit of this many items costs, in whole US dollars, never over its limit. Null when the AI isn't paid for. */
export function auditEstimate(items: number, provider: AiProvider | null, maxUsd: number): AuditEstimate | null {
  if (provider !== 'claude') return null
  const reading = items * AUDIT_READ_USD
  const visiting = (items / AUDIT_ITEMS_PER_VISIT) * AUDIT_VISIT_USD
  return { low: Math.min(maxUsd, Math.floor(reading)), high: Math.min(maxUsd, Math.ceil(reading + visiting)) }
}
