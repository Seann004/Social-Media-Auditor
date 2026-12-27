import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runCreate } from '../../../../src/features/checklistUpdate/create.js'
import { WHOLE_DOCUMENT_MAX_CHARS } from '../../../../src/features/generator/config.js'
import { startFakeClaude, streamReply, type FakeClaude } from '../../../helpers/fakeClaudeStream.js'
import { documentOf } from '../../../helpers/updateDocs.js'

/** A first checklist from a saved PDF, against a pretend Claude on this machine. Nothing is paid for. */
const RULE = '4.1 Providers must verify the age of every user before joining.'
let fake: FakeClaude
beforeEach(async () => { fake = await startFakeClaude() })
afterEach(async () => { await fake.close() })

const sentOf = (body: Record<string, unknown>) => (body.messages as { content: string }[])[0].content
const systemOf = (body: Record<string, unknown>) => (body.system as { text: string }[])[0].text

describe('a first checklist from a saved PDF', () => {
  it('reads the PDF as printed, and makes every question new', async () => {
    fake.respond((body) => {
      const system = systemOf(body)
      const reply = system.includes('You turn the requirements')
        ? { checks: [{ requirementId: 'R1', itemName: 'Age check', text: 'Does the service verify the age of every user?', helpText: '1. Sign up.', evidenceSource: 'product' }] }
        : system.includes('You review the checks') ? { changes: [] }
        : { requirements: [{ section: 'Age assurance', reference: '4.1', statement: 'Verify the age of every user.', level: 'requirement', verbatimClauseText: RULE.slice(4) }] }
      return streamReply(JSON.stringify(reply), { inputTokens: 1000, outputTokens: 100 })
    })
    const { draft, result } = await runCreate({ after: await documentOf([RULE]), apiKey: 'sk-test' }, { baseURL: fake.baseURL, maxRetries: 0 })
    expect(sentOf(fake.bodies[0])).toContain(RULE)
    expect(draft.items).toHaveLength(1)
    expect(draft.items[0]).toMatchObject({ itemDescription: 'Does the service verify the age of every user?', reference: '4.1', verbatimClauseText: RULE.slice(4), rowType: 'ITEM', evidenceSource: 'product' })
    expect(draft.categories).toEqual([draft.items[0].category])
    expect(result.questions).toEqual([{ itemId: draft.items[0].itemId, kind: 'new', was: null, now: draft.items[0], reason: null, changes: [], decision: 'applied' }])
    expect(result.costUsd).toBeGreaterThan(0)
  })

  it('pays nothing for a document that is too long', async () => {
    const long = await documentOf([RULE])
    const [line] = long.lines
    const after = { ...long, lines: [{ ...line, words: [{ ...line.words[0], text: 'x'.repeat(WHOLE_DOCUMENT_MAX_CHARS + 1) }] }] }
    await expect(runCreate({ after, apiKey: 'sk-test' }, { baseURL: fake.baseURL })).rejects.toThrow(/too long/)
    expect(fake.bodies).toEqual([])
  })
})
