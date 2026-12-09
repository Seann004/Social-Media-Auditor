/**
 * The scoring table of the TikTok known-answer run (scoreTikTok.ts), kept apart so it can be tested without running
 * anything: the expected answers, the go-ahead, the worst-case token use, and right / wrong / no answer per item.
 */
import { runTokenCap } from '../src/features/evidence/appBudget.js'
import { z } from 'zod'
import {
  APP_MAX_SIGN_IN_STEPS,
  APP_MAX_STEPS_WIDE_CHECK,
  APP_STEP_INPUT_TOKENS,
  APP_STEP_OUTPUT_TOKENS,
  MAX_INPUT_TOKENS_PER_CALL,
  MAX_OUTPUT_TOKENS_PER_CALL,
} from '../src/features/evidence/config.js'

export interface ExpectedAnswer {
  itemId: string
  expected: 'yes' | 'no'
}

export type Verdict = 'right' | 'wrong' | 'no answer' | 'not run'

export interface ScoreRow extends ExpectedAnswer {
  got: string | null
  verdict: Verdict
}

export interface ScoreTable {
  rows: ScoreRow[]
  score: { right: number; wrong: number; noAnswer: number; notRun: number; total: number; percent: number }
}

const expectedSchema = z.array(z.object({ itemId: z.string().min(1), expected: z.enum(['yes', 'no']) }))

/** The expected answers file: a list of item ids with "yes" or "no". Throws on an empty list or any other answer. */
export function parseExpected(json: string): ExpectedAnswer[] {
  const list = expectedSchema.parse(JSON.parse(json))
  if (list.length === 0) throw new Error('Add the expected answers first: a list of {"itemId": "...", "expected": "yes" | "no"}.')
  return list
}

export const goAheadGiven = (args: readonly string[]): boolean => args.includes('--yes')

/**
 * The most tokens the run can use: every item using the wide step budget plus every sign-in step (which still ask the AI),
 * a full judge call and its second check; but never more than the run's cap for that many items plus the one AI call that
 * may pass it.
 */
export function worstCaseTokens(itemCount: number): number {
  const step = APP_STEP_INPUT_TOKENS + APP_STEP_OUTPUT_TOKENS
  const judgeCall = MAX_INPUT_TOKENS_PER_CALL + MAX_OUTPUT_TOKENS_PER_CALL
  const perItem = (APP_MAX_STEPS_WIDE_CHECK + APP_MAX_SIGN_IN_STEPS) * step + 2 * judgeCall
  return Math.min(runTokenCap(itemCount) + judgeCall, itemCount * perItem)
}

export function planMessage(itemCount: number): string {
  return [
    `This checks ${itemCount} items in the app with the paid AI and uses at most ${worstCaseTokens(itemCount).toLocaleString('en-US')} tokens.`,
    'Nothing has run yet. Run again with --yes to start.',
  ].join('\n')
}

function verdictOf(expected: ExpectedAnswer['expected'], got: string | null | undefined): Verdict {
  if (got === undefined) return 'not run'
  if (got === null) return 'no answer'
  return got === expected ? 'right' : 'wrong'
}

export function scoreAnswers(expected: readonly ExpectedAnswer[], suggestions: ReadonlyArray<{ itemId: string; suggestedResult: string | null }>): ScoreTable {
  const gotOf = new Map(suggestions.map((s) => [s.itemId, s.suggestedResult]))
  const rows = expected.map((e) => {
    const got = gotOf.get(e.itemId)
    return { ...e, got: got ?? null, verdict: verdictOf(e.expected, got) }
  })
  const count = (verdict: Verdict): number => rows.filter((r) => r.verdict === verdict).length
  const right = count('right')
  return {
    rows,
    score: {
      right,
      wrong: count('wrong'),
      noAnswer: count('no answer'),
      notRun: count('not run'),
      total: rows.length,
      percent: rows.length === 0 ? 0 : Math.round((right / rows.length) * 100),
    },
  }
}
