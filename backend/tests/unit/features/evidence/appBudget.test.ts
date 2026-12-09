import { describe, expect, it } from 'vitest'
import { itemTokenLimit, ONE_STEP_TOKENS, runTokenCap } from '../../../../src/features/evidence/appBudget.js'
import { APP_MAX_TOKENS_PER_RUN, APP_TOKENS_PER_ITEM } from '../../../../src/features/evidence/config.js'

describe('runTokenCap', () => {
  it('gives each checked item its own allowance', () => {
    expect(runTokenCap(1)).toBe(APP_TOKENS_PER_ITEM)
    expect(runTokenCap(6)).toBe(6 * APP_TOKENS_PER_ITEM)
  })

  it('never goes over the run ceiling, and is at least one item’s allowance', () => {
    expect(runTokenCap(1000)).toBe(APP_MAX_TOKENS_PER_RUN)
    expect(runTokenCap(0)).toBe(APP_TOKENS_PER_ITEM)
  })
})

describe('itemTokenLimit', () => {
  it('lets an item use an equal share of what is left', () => {
    expect(itemTokenLimit({ used: 0, runCap: 300_000, itemsLeft: 6, reserve: 0 })).toBe(50_000)
    expect(itemTokenLimit({ used: 120_000, runCap: 300_000, itemsLeft: 3, reserve: 0 })).toBe(180_000)
  })

  it('gives the last item everything that is left', () => {
    expect(itemTokenLimit({ used: 250_000, runCap: 300_000, itemsLeft: 1, reserve: 0 })).toBe(300_000)
  })

  it('gives nothing more once the run cap is used', () => {
    expect(itemTokenLimit({ used: 310_000, runCap: 300_000, itemsLeft: 2, reserve: 0 })).toBe(310_000)
  })

  it('keeps one step back, so a check that passes its share by one step leaves its judge under the cap', () => {
    expect(itemTokenLimit({ used: 0, runCap: 300_000, itemsLeft: 1 })).toBe(300_000 - ONE_STEP_TOKENS)
  })
})
