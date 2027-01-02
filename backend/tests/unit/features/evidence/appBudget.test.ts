import { describe, expect, it } from 'vitest'
import { auditEstimate, auditMaxUsd, auditTokenCap, itemTokenLimit, looksWithin, MIN_LOOK_TOKENS, ONE_STEP_TOKENS, runCostCap, runTokenCap, visitTokenLimit } from '../../../../src/features/evidence/appBudget.js'
import { APP_JUDGE_TOKENS, APP_MAX_TOKENS_PER_RUN, APP_TOKENS_PER_ITEM, AUDIT_VISIT_TOKENS } from '../../../../src/features/evidence/config.js'

describe('what a run of picked items may cost', () => {
  it.each([[0, 0.96], [1, 0.96], [2, 1.22], [5, 2], [1000, 2]])('for %i items it is $%d', (items, usd) => {
    expect(runCostCap(items)).toBeCloseTo(usd, 10)
  })

  it('is turned into tokens', () => {
    expect(runTokenCap(1)).toBe(480_000)
    expect(runTokenCap(5)).toBe(APP_MAX_TOKENS_PER_RUN)
    expect(APP_MAX_TOKENS_PER_RUN).toBe(1_000_000)
  })
})

describe('a run of one item', () => {
  it('has room to read every saved page for the first time and still to look in the app', () => {
    const readingOnce = 2 * 100_000
    expect(runTokenCap(1) - readingOnce).toBeGreaterThan(APP_TOKENS_PER_ITEM)
  })
})

describe('itemTokenLimit', () => {
  it('lets an item use an equal share of what is left', () => {
    expect(itemTokenLimit({ used: 0, runCap: 300_000, itemsLeft: 6, reserve: 0, judgeReserve: 0 })).toBe(50_000)
    expect(itemTokenLimit({ used: 120_000, runCap: 300_000, itemsLeft: 3, reserve: 0, judgeReserve: 0 })).toBe(180_000)
  })

  it('gives the last item everything that is left', () => {
    expect(itemTokenLimit({ used: 250_000, runCap: 300_000, itemsLeft: 1, reserve: 0, judgeReserve: 0 })).toBe(300_000)
  })

  it('gives nothing more once the run cap is used', () => {
    expect(itemTokenLimit({ used: 310_000, runCap: 300_000, itemsLeft: 2, reserve: 0, judgeReserve: 0 })).toBe(310_000)
  })

  it('keeps each item\u2019s judge call back, so the last item is still judged after the earlier judges (real run, 21 Dec 2026)', () => {
    // Three items at 300 000: the third starts at 238 000 used, and its own judge needs about 24 000 more.
    const limit = itemTokenLimit({ used: 238_000, runCap: 300_000, itemsLeft: 1 })
    expect(limit + APP_JUDGE_TOKENS + ONE_STEP_TOKENS).toBeLessThanOrEqual(300_000)
    // The first item's share leaves room for all three judges.
    const first = itemTokenLimit({ used: 0, runCap: 150_000, itemsLeft: 3 })
    expect(first).toBe(Math.floor((150_000 - ONE_STEP_TOKENS - 3 * APP_JUDGE_TOKENS) / 3))
  })

  it('keeps one step back, so a check that passes its share by one step leaves its judge under the cap', () => {
    expect(itemTokenLimit({ used: 0, runCap: 300_000, itemsLeft: 1, judgeReserve: 0 })).toBe(300_000 - ONE_STEP_TOKENS)
  })
})

describe('looksWithin', () => {
  const ask = { used: 400_000, judgeReserve: 15_000, reserve: 0 }
  it('counts only the looks that leave room for some steps and the judge', () => {
    expect(looksWithin({ ...ask, runCap: 400_000 + 2 * (15_000 + MIN_LOOK_TOKENS), itemsLeft: 4 })).toBe(2)
    expect(looksWithin({ ...ask, runCap: 900_000, itemsLeft: 3 })).toBe(3)
  })

  it('is none when what is left pays for no look', () => {
    expect(looksWithin({ ...ask, runCap: 411_000, itemsLeft: 3 })).toBe(0)
    expect(looksWithin({ ...ask, runCap: 300_000, itemsLeft: 3 })).toBe(0)
  })
})

describe('visitTokenLimit', () => {
  it('gives each visit of an audit the same, whatever was used before', () => {
    expect(visitTokenLimit({ used: 0, cap: 4_000_000 })).toBe(AUDIT_VISIT_TOKENS)
    expect(visitTokenLimit({ used: 2_000_000, cap: 4_000_000 })).toBe(2_000_000 + AUDIT_VISIT_TOKENS)
  })

  it('gives less near the cap, so that what a visit saw can still be judged under it', () => {
    const limit = visitTokenLimit({ used: 970_000, cap: 1_000_000 })
    expect(limit).toBeLessThan(970_000 + AUDIT_VISIT_TOKENS)
    expect(limit + ONE_STEP_TOKENS + APP_JUDGE_TOKENS).toBe(1_000_000)
  })
})

describe('what one audit may cost', () => {
  it('is the limit set on the server, turned into tokens', () => {
    expect(auditMaxUsd({ EVIDENCE_AUDIT_MAX_USD: '7.5' })).toBe(7.5)
    expect(auditTokenCap({ EVIDENCE_AUDIT_MAX_USD: '3.6' })).toBe(1_800_000)
  })

  it.each([undefined, '', '  ', 'fifteen', '0', '-3', 'Infinity', '15 dollars'])('is 15 dollars when the server says %s', (value) => {
    expect(auditMaxUsd({ EVIDENCE_AUDIT_MAX_USD: value })).toBe(15)
    expect(auditTokenCap({ EVIDENCE_AUDIT_MAX_USD: value })).toBe(7_500_000)
  })
})

describe('auditEstimate', () => {
  it.each([
    [122, 15, { low: 5, high: 13 }],
    [3, 15, { low: 0, high: 1 }],
    [0, 15, { low: 0, high: 0 }],
    [400, 15, { low: 15, high: 15 }],
    [122, 7.5, { low: 5, high: 7.5 }],
  ])('for %i items with a limit of %d dollars', (items, limit, price) => {
    expect(auditEstimate(items, 'claude', limit)).toEqual(price)
  })

  it.each(['groq', null] as const)('is none with another AI (%s)', (provider) => {
    expect(auditEstimate(122, provider, 15)).toBeNull()
  })
})
