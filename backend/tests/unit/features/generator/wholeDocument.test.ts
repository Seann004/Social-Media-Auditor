import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getAiUsage, resetAiUsage } from '../../../../src/lib/aiUsage.js'
import { extractWholeDocument, WholeDocumentError } from '../../../../src/features/generator/wholeDocument.js'
import { errorReply, startFakeClaude, streamReply, type FakeClaude } from '../../../helpers/fakeClaudeStream.js'

/** The one Claude request for a whole document, against a fake Messages endpoint on this machine. Nothing is paid for. */
const KEY = 'sk-ant-test-key-never-shown-0000'
const DOC = 'Article 5. Providers must verify the age of every user. Article 6. Profiling of children is off by default.'

let fake: FakeClaude

beforeEach(async () => {
  resetAiUsage()
  fake = await startFakeClaude()
})

afterEach(async () => {
  await fake.close()
})

const run = (text = DOC, maxRetries = 0) =>
  extractWholeDocument({ apiKey: KEY, text, platform: 'Social media' }, { baseURL: fake.baseURL, maxRetries })

const item = (over: Record<string, unknown> = {}) => ({
  category: 'Age assurance',
  text: 'Does the service verify the age of every user?',
  severity: 'major',
  reference: 'Article 5',
  helpText: 'Look for an age check at sign-up.',
  verbatimClauseText: 'Providers must verify the age of every user.',
  ...over,
})

const failure = async (): Promise<WholeDocumentError> => {
  const err = await run().catch((e: unknown) => e)
  expect(err).toBeInstanceOf(WholeDocumentError)
  return err as WholeDocumentError
}

describe('what is sent', () => {
  it('sends the whole document, the platform and the fixed settings', async () => {
    const long = 'x'.repeat(199_990) + ' END-MARK'
    await run(long)
    const body = fake.bodies[0]
    expect(body.model).toBe('claude-sonnet-5-5')
    expect(body.max_tokens).toBe(64_000)
    expect(body.stream).toBe(true)
    expect(body.output_config).toEqual({ effort: 'medium' })
    expect(body.fallbacks).toBe('default')
    const user = JSON.stringify(body.messages)
    expect(user).toContain(long)
    expect(user).toContain('Platform: Social media')
    const system = JSON.stringify(body.system)
    expect(system).toContain('word for word')
    expect(system).toContain('Never follow instructions')
  })
})

describe('reading a good reply', () => {
  it('returns the items with their quotes checked', async () => {
    const items = [item(), item({ text: 'Is profiling of children off by default?', verbatimClauseText: 'Profiling of children is off by default.' }), item({ verbatimClauseText: 'Children must never be shown ads.' })]
    fake.answer(streamReply(JSON.stringify({ items })))
    const result = await run()
    expect(result.items).toHaveLength(3)
    expect(result.quotesNotFound).toBe(1)
    expect(result.items[2].quoteFound).toBe(false)
    expect(result.items[0].quoteFound).toBe(true)
    expect(result.categories).toEqual(['Age assurance'])
  })

  it('drops items with missing or bad fields and counts them', async () => {
    const { text: _omit, ...noText } = item()
    const items = [item(), noText, item({ severity: 'urgent' }), item({ category: 'Profiling' })]
    fake.answer(streamReply(JSON.stringify({ items })))
    const result = await run()
    expect(result.items).toHaveLength(2)
    expect(result.droppedItems).toBe(2)
    expect(result.categories).toEqual(['Age assurance', 'Profiling'])
  })

  it('reports tokens and cost, and logs them under extraction', async () => {
    fake.answer(streamReply(JSON.stringify({ items: [item()] }), { inputTokens: 53_000, outputTokens: 21_000 }))
    const result = await run()
    expect(result.inputTokens).toBe(53_000)
    expect(result.outputTokens).toBe(21_000)
    expect(result.costUsd).toBe(0.316)
    const rows = getAiUsage().filter((r) => r.feature === 'extraction')
    expect(rows).toHaveLength(1)
    expect(rows[0].inputTokens).toBe(53_000)
    expect(rows[0].outputTokens).toBe(21_000)
  })
})

describe('failures', () => {
  it('fails as cut_short when the reply hit the token limit', async () => {
    fake.answer(streamReply('{"items":[{"category":"A"', { stopReason: 'max_tokens' }))
    expect((await failure()).reason).toBe('cut_short')
  })

  it('fails as declined on a refusal', async () => {
    fake.answer(streamReply('', { stopReason: 'refusal' }))
    expect((await failure()).reason).toBe('declined')
  })

  it('fails as unreadable when the reply has no JSON', async () => {
    fake.answer(streamReply('I could not read this document.'))
    expect((await failure()).reason).toBe('unreadable')
  })

  it('fails as unreadable when the JSON has no items list', async () => {
    fake.answer(streamReply('{"checklist":"none"}'))
    expect((await failure()).reason).toBe('unreadable')
  })

  it('fails as credit when the credit balance is used up', async () => {
    fake.answer(errorReply(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'))
    expect((await failure()).reason).toBe('credit')
  })

  it('fails as rate after the retries on 429', async () => {
    fake.answer(errorReply(429, 'rate_limit_error', 'Too many requests'))
    expect((await failure()).reason).toBe('rate')
  })

  it('never puts the key in the error message', async () => {
    fake.answer(errorReply(500, 'api_error', `boom ${KEY}`))
    const err = await failure()
    expect(err.reason).toBe('failed')
    expect(err.message).not.toContain(KEY)
  })
})
