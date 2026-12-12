import { describe, it, expect } from 'vitest'
import { buildPrompt, type AssessItem } from '../../../../src/features/evidence/assess.js'
import { APP_PROMPT_VERSION } from '../../../../src/features/evidence/config.js'
import type { Passage } from '../../../../src/features/evidence/types.js'

const item: AssessItem = { id: 'i1', guidelineId: 'g1', category: 'Privacy', name: null, text: 'Direct messages are off by default for users under 16', helpText: null }
const passage: Passage = { id: 'p1', pageId: 'pg1', position: 0, kind: 'text', text: 'Every settings section found was opened.' }
const appSystem = (): string => buildPrompt([item], [passage], 'TikTok', 'app').system
const rule11 = (): string => appSystem().split('\n').find((line) => line.startsWith('11. ')) ?? ''

describe('app judge rule 11: "off by default" from a full sweep of an untouched account', () => {
  it('lets an item about a feature being off or not offered by default get "yes" resting on a search', () => {
    expect(rule11()).toMatch(/off, disabled or not offered by default for an age group/)
    expect(rule11()).toMatch(/"yes" with notFoundAfterSearch true/)
  })

  it('only with the full-sweep line, for an untouched account of that age group, when none of its pages shows the feature', () => {
    expect(rule11()).toMatch(/Every settings section found was opened\./)
    expect(rule11()).toMatch(/untouched account of that age group/)
    expect(rule11()).toMatch(/none of the pages that account opened shows the feature or anything related/)
  })

  it('caps the confidence at medium and quotes the sweep line', () => {
    expect(rule11()).toMatch(/Confidence at most "medium"/)
    expect(rule11()).toMatch(/Quote that step line/)
  })

  it('is only in the app prompt, version v7', () => {
    expect(buildPrompt([item], [passage], 'TikTok', 'pages').system).not.toMatch(/^11\. /m)
    expect(APP_PROMPT_VERSION).toBe('app-evidence-v10')
  })
})
