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

/** Text the AI keeps for reuse costs more when it is new, and a tenth when it was sent a short while ago. */
const REUSED_TEXT_RATE = 0.1
/** What new text costs, and how long it counts as kept: a little less than it is. */
const KEPT = { hour: { newRate: 2, forMs: 55 * 60_000 }, minutes: { newRate: 1.25, forMs: 240_000 } }
const PICTURE_TOKENS = 1_600

interface KeptText {
  text: string
  kind: keyof typeof KEPT
}

interface Sent {
  texts: readonly KeptText[]
  at: number
}

const MAX_SENT = 8
/** The texts of each run's latest questions that are kept for reuse, in their order, and when they were sent. The newest first. */
const lastSent = new WeakMap<TokenMeter, readonly Sent[]>()

const keptTexts = (parts: readonly AiPart[]): KeptText[] =>
  parts.flatMap((p) => (p.type === 'text' && p.cache !== undefined ? [{ text: p.text, kind: p.cache === 'hour' ? ('hour' as const) : ('minutes' as const) }] : []))

export function questionCost(meter: TokenMeter, system: string, parts: readonly AiPart[], now: number): number {
  const kept = keptTexts(parts)
  const sent = lastSent.get(meter) ?? []
  // A text is only reused when everything before it is the same too.
  const isReused = (at: number): boolean => sent.some((last) => kept.slice(0, at + 1).every(({ text, kind }, i) => last.texts[i]?.text === text && now - last.at < KEPT[kind].forMs))
  const keptCost = kept.reduce((sum, { text, kind }, i) => sum + Math.ceil(estimateTokens(text) * (isReused(i) ? REUSED_TEXT_RATE : KEPT[kind].newRate)), 0)
  const others = parts.reduce((sum, p) => sum + (p.type === 'image' ? PICTURE_TOKENS : p.cache !== undefined ? 0 : estimateTokens(p.text)), 0)
  return keptCost + others + estimateTokens(system) + MAX_OUTPUT_TOKENS_PER_CALL
}

/** Remembers that these pages were sent, so that the next question about them counts at its lower price. */
export function noteSent(meter: TokenMeter, parts: readonly AiPart[], now: number): void {
  lastSent.set(meter, [{ texts: keptTexts(parts), at: now }, ...(lastSent.get(meter) ?? [])].slice(0, MAX_SENT))
}

/** What to keep back for judging an item after a visit: the saved pages at their lower price, and what the visit showed. */
export function judgeReserveOf(map: AppMap): number {
  const length = map.pages.reduce((sum, page) => sum + page.passages.reduce((s, p) => s + estimateTokens(p.text), 0), 0)
  // Pages that don't all fit are picked anew for each item, so they are never reused.
  const isReused = length <= MAP_MAX_INPUT_TOKENS
  const reading = isReused ? length * REUSED_TEXT_RATE : MAP_MAX_INPUT_TOKENS * KEPT.hour.newRate
  return APP_JUDGE_TOKENS + Math.ceil(reading) + MAX_OUTPUT_TOKENS_PER_CALL
}
