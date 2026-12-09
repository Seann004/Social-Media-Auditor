import { describe, expect, it } from 'vitest'
import { runTokenCap } from '../../../src/features/evidence/appBudget.js'
import { goAheadGiven, parseExpected, planMessage, scoreAnswers, worstCaseTokens } from '../../../scripts/tiktokScore.js'
import { APP_MAX_SIGN_IN_STEPS, APP_MAX_STEPS_WIDE_CHECK, APP_MAX_TOKENS_PER_RUN, APP_STEP_INPUT_TOKENS, APP_STEP_OUTPUT_TOKENS, MAX_INPUT_TOKENS_PER_CALL, MAX_OUTPUT_TOKENS_PER_CALL } from '../../../src/features/evidence/config.js'

/** The TikTok scoring table, without running anything. */
describe('scoreAnswers', () => {
  const expected = [
    { itemId: 'a', expected: 'yes' as const },
    { itemId: 'b', expected: 'no' as const },
    { itemId: 'c', expected: 'yes' as const },
    { itemId: 'd', expected: 'no' as const },
  ]

  it('marks each item right, wrong, no answer or not run, and works out the score', () => {
    const table = scoreAnswers(expected, [
      { itemId: 'a', suggestedResult: 'yes' },
      { itemId: 'b', suggestedResult: 'yes' },
      { itemId: 'c', suggestedResult: null },
    ])
    expect(table.rows.map((r) => [r.itemId, r.verdict])).toEqual([
      ['a', 'right'],
      ['b', 'wrong'],
      ['c', 'no answer'],
      ['d', 'not run'],
    ])
    expect(table.score).toEqual({ right: 1, wrong: 1, noAnswer: 1, notRun: 1, total: 4, percent: 25 })
  })

  it('counts "partially" as wrong for a yes or no item', () => {
    const table = scoreAnswers([{ itemId: 'a', expected: 'yes' }], [{ itemId: 'a', suggestedResult: 'partially' }])
    expect(table.rows[0]?.verdict).toBe('wrong')
  })
})

describe('the go-ahead', () => {
  it('starts only with --yes', () => {
    expect(goAheadGiven(['--project', 'p'])).toBe(false)
    expect(goAheadGiven(['--project', 'p', '--yes'])).toBe(true)
  })

  it('the message before starting gives the item count and the most tokens it can use', () => {
    const message = planMessage(5)
    expect(message).toContain('5 items')
    expect(message).toContain(worstCaseTokens(5).toLocaleString('en-US'))
    expect(message).toContain('--yes')
  })

  it('counts sign-in steps, the judge and its second check for each item', () => {
    const step = APP_STEP_INPUT_TOKENS + APP_STEP_OUTPUT_TOKENS
    const judgeCall = MAX_INPUT_TOKENS_PER_CALL + MAX_OUTPUT_TOKENS_PER_CALL
    expect(worstCaseTokens(1)).toBe(Math.min(runTokenCap(1) + judgeCall, (APP_MAX_STEPS_WIDE_CHECK + APP_MAX_SIGN_IN_STEPS) * step + 2 * judgeCall))
  })

  it('estimates the run’s cap for that many items, plus the one AI call that may pass it', () => {
    const judgeCall = MAX_INPUT_TOKENS_PER_CALL + MAX_OUTPUT_TOKENS_PER_CALL
    expect(worstCaseTokens(6)).toBe(runTokenCap(6) + judgeCall)
    expect(worstCaseTokens(1)).toBeLessThan(worstCaseTokens(2))
    expect(worstCaseTokens(1_000)).toBe(APP_MAX_TOKENS_PER_RUN + judgeCall)
  })
})

describe('parseExpected', () => {
  it('reads a list of item ids with yes or no', () => {
    expect(parseExpected('[{"itemId":"x","expected":"yes"}]')).toEqual([{ itemId: 'x', expected: 'yes' }])
  })

  it('refuses an empty list or a wrong answer', () => {
    expect(() => parseExpected('[]')).toThrow(/expected answers/)
    expect(() => parseExpected('[{"itemId":"x","expected":"maybe"}]')).toThrow()
  })
})
