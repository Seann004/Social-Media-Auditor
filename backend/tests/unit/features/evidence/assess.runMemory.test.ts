import { describe, expect, it } from 'vitest'
import { buildPrompt, type AssessItem } from '../../../../src/features/evidence/assess.js'
import { APP_PROMPT_VERSION } from '../../../../src/features/evidence/config.js'
import type { Passage } from '../../../../src/features/evidence/types.js'

const ITEM: AssessItem = { id: 'i1', guidelineId: 'g1', category: 'Privacy', name: null, text: 'Can teens limit who messages them?', helpText: null }
const PASSAGE: Passage = { id: 'p1', pageId: 'pg1', position: 1, text: 'Only people you follow can message you.' } as Passage

describe('the judge prompt and the run memory', () => {
  it('marks a passage another item of the run recorded', () => {
    const { user } = buildPrompt([ITEM], [PASSAGE], 'Social', 'app', new Map([['p1', { account: 'Teen 15', step: 3, fromEarlierItem: true }]]))
    expect(user).toContain('"fromEarlierItem":true')
  })

  it('tells the judge such a passage is evidence as good as the item\'s own pages', () => {
    const { system } = buildPrompt([ITEM], [PASSAGE], 'Social', 'app')
    expect(system).toMatch(/fromEarlierItem/)
    expect(system).toMatch(/another item of this run/i)
    expect(system).toMatch(/may differ from the one this item is about/)
  })

  it('has a new prompt version', () => {
    expect(APP_PROMPT_VERSION).toBe('app-evidence-v10')
  })
})
