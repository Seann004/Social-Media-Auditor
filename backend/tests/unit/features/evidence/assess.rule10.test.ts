import { describe, it, expect } from 'vitest'
import { buildPrompt, type AssessItem } from '../../../../src/features/evidence/assess.js'
import { APP_PROMPT_VERSION } from '../../../../src/features/evidence/config.js'
import type { Passage } from '../../../../src/features/evidence/types.js'

const item: AssessItem = { id: 'i1', guidelineId: 'g1', category: 'Privacy', name: null, text: 'Direct messages are off by default for users under 16', helpText: null }
const passage: Passage = { id: 'p1', pageId: 'pg1', position: 0, kind: 'text', text: 'Accounts under 16 do not have direct messaging.' }
const appSystem = (): string => buildPrompt([item], [passage], 'TikTok', 'app').system
const rule10 = (): string => appSystem().split('\n').find((line) => line.startsWith('10. ')) ?? ''

describe('app judge rule 10: not available at all counts as off by default', () => {
  it('lets "not available at all to an age group" answer yes for off by default for that age', () => {
    expect(rule10()).toMatch(/not available at all to an age group/)
    expect(rule10()).toMatch(/enough for "yes" on an item asking whether the feature is off, disabled or restricted by default for that age group/)
  })

  it('is limited to that age group', () => {
    expect(rule10()).toMatch(/says nothing about other age groups/)
  })

  it('asks for the sentence to be quoted', () => {
    expect(rule10()).toMatch(/quote that sentence/)
  })

  it('is only in the app prompt', () => {
    expect(buildPrompt([item], [passage], 'TikTok', 'pages').system).not.toMatch(/not available at all to an age group/)
  })

  it('is in prompt version v7', () => {
    expect(APP_PROMPT_VERSION).toBe('app-evidence-v10')
  })
})
