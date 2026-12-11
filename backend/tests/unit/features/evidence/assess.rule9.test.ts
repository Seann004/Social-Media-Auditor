import { describe, it, expect } from 'vitest'
import { buildPrompt, type AssessItem } from '../../../../src/features/evidence/assess.js'
import { APP_PROMPT_VERSION } from '../../../../src/features/evidence/config.js'
import type { Passage } from '../../../../src/features/evidence/types.js'

const item: AssessItem = { id: 'i1', guidelineId: 'g1', category: 'Reporting', name: null, text: 'Users can report a video', helpText: null }
const passage: Passage = { id: 'p1', pageId: 'pg1', position: 0, kind: 'text', text: 'Report' }
const appSystem = (): string => buildPrompt([item], [passage], 'TikTok', 'app').system
const rule9 = (): string => appSystem().split('\n').find((line) => line.startsWith('9. ')) ?? ''

describe('app judge rule 9: a shown control counts', () => {
  it('lets a step page that names the control answer yes for can-users items', () => {
    expect(rule9()).toMatch(/exists or can be used/)
    expect(rule9()).toMatch(/step page \(not a help page\) that shows the control by name is enough for "yes"/)
  })

  it('keeps partially for multi-part items with an unseen part', () => {
    expect(rule9()).toMatch(/"partially" only when the item has several parts and a part was not shown/)
  })

  it('says a seen control never proves a default', () => {
    expect(rule9()).toMatch(/never proves what is on by default: rule 6 still decides defaults/)
  })

  it('is only in the app prompt', () => {
    expect(buildPrompt([item], [passage], 'TikTok', 'pages').system).not.toMatch(/shows the control by name/)
  })

  it('is in a prompt version after v2', () => {
    expect(APP_PROMPT_VERSION).not.toBe('app-evidence-v2')
  })
})
