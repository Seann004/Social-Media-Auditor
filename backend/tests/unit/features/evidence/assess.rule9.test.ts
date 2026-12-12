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

  it('keeps partially for an item naming a separate feature that was not seen at all', () => {
    expect(rule9()).toMatch(/"Partially" is for an item naming a separate feature that was not seen at all/)
  })

  it("lets a shown control with the app's own words for it prove the whole feature those words describe", () => {
    expect(rule9()).toMatch(/with the app's own words for what it does, proves the whole feature those words describe/)
  })

  it('never answers partially because a flow was not walked through, since SafetyAudit stops before such steps', () => {
    expect(rule9()).toMatch(/Not walking through its flow \(pairing, sending a report\) never makes it "partially"/)
    expect(rule9()).toMatch(/SafetyAudit stops before such steps on purpose/)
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
