/** What a question about every saved page costs, worked out before it is sent: it may be the most expensive call of a run. */
import type { AiPart } from './aiTypes.js'
import type { AppMap } from './appMap.js'
import { estimateTokens } from './assess.js'
import { APP_JUDGE_TOKENS, MAP_MAX_INPUT_TOKENS, MAX_OUTPUT_TOKENS_PER_CALL } from './config.js'
import type { TokenMeter } from './runnerAssess.js'

/** The question would take the run over its money limit, so it wasn't sent. */
export class OverBudgetError extends Error {
  constructor() {
    super('The next question would take the run over its limit.')
    this.name = 'OverBudgetError'
  }
}

/** Text the AI keeps for reuse costs a quarter more when it is new, and a tenth when it was sent a short while ago. */
const NEW_TEXT_RATE = 1.25
const REUSED_TEXT_RATE = 0.1
/** It is kept for 5 minutes. */
const REUSED_FOR_MS = 240_000
const PICTURE_TOKENS = 1_600

/** The pages each run sent last, and when. */
const lastSent = new WeakMap<TokenMeter, { text: string; at: number }>()

const keptText = (parts: readonly AiPart[]): string => parts.flatMap((p) => (p.type === 'text' && p.cache === true ? [p.text] : [])).join('')

export function questionCost(meter: TokenMeter, system: string, parts: readonly AiPart[], now: number): number {
  const kept = keptText(parts)
  const last = lastSent.get(meter)
  const rate = last !== undefined && last.text === kept && now - last.at < REUSED_FOR_MS ? REUSED_TEXT_RATE : NEW_TEXT_RATE
  const others = parts.reduce((sum, p) => sum + (p.type === 'image' ? PICTURE_TOKENS : p.cache === true ? 0 : estimateTokens(p.text)), 0)
  return Math.ceil(estimateTokens(kept) * rate) + others + estimateTokens(system) + MAX_OUTPUT_TOKENS_PER_CALL
}

/** Remembers that these pages were sent, so that the next question about them counts at its lower price. */
export function noteSent(meter: TokenMeter, parts: readonly AiPart[], now: number): void {
  lastSent.set(meter, { text: keptText(parts), at: now })
}

/** What to keep back for judging an item after a visit: the visit changes the pages, so they are paid for in full again. */
export function judgeReserveOf(map: AppMap): number {
  const length = map.pages.reduce((sum, page) => sum + page.passages.reduce((s, p) => s + estimateTokens(p.text), 0), 0)
  return Math.max(APP_JUDGE_TOKENS, Math.ceil(Math.min(length, MAP_MAX_INPUT_TOKENS) * NEW_TEXT_RATE) + MAX_OUTPUT_TOKENS_PER_CALL)
}
