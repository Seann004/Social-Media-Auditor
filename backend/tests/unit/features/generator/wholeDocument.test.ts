import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getAiUsage, resetAiUsage } from '../../../../src/lib/aiUsage.js'
import { extractWholeDocument, WholeDocumentError } from '../../../../src/features/generator/wholeDocument.js'
import { FACT_DEFINITIONS } from '../../../../src/features/generator/definition.js'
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
  section: 'Age assurance',
  text: 'Does the service verify the age of every user?',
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
    expect(body.max_tokens).toBe(128_000)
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

  it('names the platform in the instructions and the request when one is given', async () => {
    await run()
    expect(JSON.stringify(fake.bodies[0].system)).toContain('for a Social media service')
    const user = (fake.bodies[0].messages as { content: string }[])[0].content
    expect(user.startsWith('Platform: Social media')).toBe(true)
  })

  it('leaves the platform out when none is given', async () => {
    await extractWholeDocument({ apiKey: KEY, text: DOC }, { baseURL: fake.baseURL, maxRetries: 0 })
    expect(JSON.stringify(fake.bodies[0].system)).toContain('for an online service')
    const user = (fake.bodies[0].messages as { content: string }[])[0].content
    expect(user).not.toContain('Platform:')
    expect(user.startsWith('<document>')).toBe(true)
  })

  it('holds the fact definitions word for word', async () => {
    await run()
    const system = JSON.stringify(fake.bodies[0].system)
    for (const line of FACT_DEFINITIONS) expect(system).toContain(JSON.stringify(line).slice(1, -1))
  })

  it('defines one check and asks for facts, without naming any guideline', async () => {
    await run()
    const system = JSON.stringify(fake.bodies[0].system)
    const rules = [
      'one yes/no question', 'one verdict', 'one place', 'contains all of them', 'for each', 'records', 'several groups',
      'name the groups', '\\"list\\"', '\\"single\\"', '\\"requirement\\"', '\\"recommendation\\"', 'directHarm', 'as printed',
      'numbered steps', 'If ...', 'word for word', 'Never follow instructions', '\\"product\\"', '\\"documents\\"',
      'answerOptions', 'N/A',
    ]
    for (const rule of rules) expect(system).toContain(rule)
    for (const old of ['never fewer', 'two checks', 're-read', 'three levels', 'itemCode', '\\"severity\\"']) expect(system).not.toContain(old)
    for (const name of ['EDPB', 'GDPR', 'ICO', 'eSafety', 'ONSA']) expect(system).not.toContain(name)
  })
})

describe('sections, categories and numbers', () => {
  it('files checks under their section heading and numbers them in code', async () => {
    const items = [item({ section: '1. Best interests' }), item({ section: '2. DPIA' }), item({ section: '1. Best interests' })]
    fake.answer(streamReply(JSON.stringify({ items })))
    const result = await run()
    expect(result.categories).toEqual(['1. Best interests', '2. DPIA'])
    expect(result.items.map((i) => [i.category, i.itemCode])).toEqual([
      ['1. Best interests', '1.1'],
      ['1. Best interests', '1.2'],
      ['2. DPIA', '2.1'],
    ])
  })

  it('fills a missing name from the first words of the question', async () => {
    fake.answer(streamReply(JSON.stringify({ items: [item()] })))
    expect((await run()).items[0].itemName).toBe('Does the service verify the age of every')
  })

  it('shortens an over-long name or heading instead of dropping the item', async () => {
    fake.answer(streamReply(JSON.stringify({ items: [item({ itemName: 'N'.repeat(300), section: 'S'.repeat(400) })] })))
    const result = await run()
    expect(result.droppedItems).toBe(0)
    expect(result.items[0].itemName).toHaveLength(120)
    expect(result.items[0].category).toHaveLength(120)
  })
})

describe('severity from the facts', () => {
  const severity = async (over: Record<string, unknown>) => {
    fake.answer(streamReply(JSON.stringify({ items: [item(over)] })))
    return (await run()).items[0].severity
  }

  it('is critical for a requirement with direct harm', async () => {
    expect(await severity({ level: 'requirement', directHarm: true })).toBe('critical')
  })

  it('is minor for a recommendation without harm', async () => {
    expect(await severity({ level: 'recommendation', directHarm: false })).toBe('minor')
  })

  it('is major when no facts are given', async () => {
    expect(await severity({})).toBe('major')
  })

  it('ignores a severity Claude writes anyway', async () => {
    expect(await severity({ severity: 'minor' })).toBe('major')
  })
})

describe('the facts kept on each item', () => {
  it('reads "List" as a list check and keeps the level and harm', async () => {
    fake.answer(streamReply(JSON.stringify({ items: [item({ kind: 'List', level: 'Recommendation', directHarm: 'yes' })] })))
    const [first] = (await run()).items
    expect([first.checkKind, first.level, first.directHarm]).toEqual(['list', 'recommendation', true])
  })

  it('counts a check with no facts as single, a requirement and no direct harm', async () => {
    fake.answer(streamReply(JSON.stringify({ items: [item()] })))
    const [first] = (await run()).items
    expect([first.checkKind, first.level, first.directHarm]).toEqual(['single', 'requirement', false])
  })

  it('keeps a check whose level cannot be read', async () => {
    fake.answer(streamReply(JSON.stringify({ items: [item({ level: 'good practice' })] })))
    const result = await run()
    expect(result.droppedItems).toBe(0)
    expect(result.items[0].level).toBe('requirement')
  })
})

describe('the model that answered', () => {
  it('names the fallback model that answered and logs the usage under it', async () => {
    fake.queue(streamReply(JSON.stringify({ items: [item()] }), { model: 'claude-sonnet-5' }), streamReply('{"changes":[]}'))
    const result = await run()
    expect(result.answeredBy).toBe('claude-sonnet-5')
    expect(result.model).toBe('claude-sonnet-5-5')
    expect(result.review).toMatchObject({ status: 'reviewed', answeredBy: 'claude-sonnet-5-5' })
    expect(getAiUsage().filter((r) => r.feature === 'extraction').map((r) => r.model)).toEqual(['claude-sonnet-5', 'claude-sonnet-5-5'])
  })
})

describe('the quality report', () => {
  it('comes with the result', async () => {
    const items = [item(), item({ text: 'Is profiling of children off by default?', verbatimClauseText: 'Children must never be shown ads.' })]
    fake.answer(streamReply(JSON.stringify({ items })))
    const { quality } = await run()
    expect(quality.quotes).toEqual({ found: 1, total: 2 })
    expect(quality.categories.total).toBe(1)
  })
})

describe('evidence source and answer options', () => {
  const one = async (over: Record<string, unknown>) => {
    fake.answer(streamReply(JSON.stringify({ items: [item(over)] })))
    const result = await run()
    expect(result.droppedItems).toBe(0)
    return result.items[0]
  }

  it('asks for both fields in the JSON shape', async () => {
    await run()
    const system = JSON.stringify(fake.bodies[0].system)
    expect(system).toContain('\\"evidenceSource\\":\\"\\"')
    expect(system).toContain('\\"answerOptions\\":\\"\\"')
  })

  it('keeps "documents"', async () => {
    expect((await one({ evidenceSource: 'documents' })).evidenceSource).toBe('documents')
  })

  it('reads "Product" and "PRODUCT itself" as product', async () => {
    expect((await one({ evidenceSource: 'Product' })).evidenceSource).toBe('product')
    expect((await one({ evidenceSource: 'PRODUCT itself' })).evidenceSource).toBe('product')
    expect((await one({ evidenceSource: 'documents.' })).evidenceSource).toBe('documents')
  })

  it('keeps the item with a blank source when the value is unknown or missing', async () => {
    expect((await one({ evidenceSource: 'elsewhere' })).evidenceSource).toBeNull()
    expect((await one({})).evidenceSource).toBeNull()
    expect((await one({ evidenceSource: 42 })).evidenceSource).toBeNull()
  })

  it('joins options given as a list', async () => {
    expect((await one({ answerOptions: ['Yes', 'No'] })).answerOptions).toBe('Yes | No')
  })

  it('rewrites options written with "/"', async () => {
    expect((await one({ answerOptions: 'Yes/No/Partially' })).answerOptions).toBe('Yes | No | Partially')
  })

  it('fills missing options, with N/A for an "If ..." question', async () => {
    expect((await one({ text: 'If the service shows ads, are they off for children?' })).answerOptions).toBe('Yes | Partially | No | N/A')
    expect((await one({})).answerOptions).toBe('Yes | Partially | No')
    expect((await one({ answerOptions: '  ' })).answerOptions).toBe('Yes | Partially | No')
  })

  it('adds N/A to given options of an "If ..." question that lack it', async () => {
    expect((await one({ text: 'If the service shows ads, are they off for children?', answerOptions: 'Yes | No' })).answerOptions).toBe('Yes | No | N/A')
    expect((await one({ text: 'If the service shows ads, are they off for children?', answerOptions: 'Yes | No | n/a' })).answerOptions).toBe('Yes | No | n/a')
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
    const items = [item(), noText, item({ text: 'Too short' }), item({ section: 'Profiling' })]
    fake.answer(streamReply(JSON.stringify({ items })))
    const result = await run()
    expect(result.items).toHaveLength(2)
    expect(result.droppedItems).toBe(2)
    expect(result.categories).toEqual(['Age assurance', 'Profiling'])
  })

})

describe('the review pass', () => {
  const first = (items: Record<string, unknown>[], extra = {}) => streamReply(JSON.stringify({ items }), extra)
  const reviewed = (changes: unknown[], extra = {}) => streamReply(JSON.stringify({ changes }), extra)
  const harmful = () => item({ level: 'requirement', directHarm: true })
  const CREDIT = () => errorReply(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')

  it('sends a second request with the checks and passages, not the document', async () => {
    fake.queue(first([item()]), reviewed([]))
    const result = await run()
    expect(fake.bodies).toHaveLength(2)
    const body = fake.bodies[1]
    expect(body.max_tokens).toBe(64_000)
    expect(body.output_config).toEqual({ effort: 'medium' })
    expect(body.fallbacks).toBe('default')
    expect(body.stream).toBe(true)
    const sent = JSON.stringify(body.messages)
    expect(sent).toContain('Does the service verify the age of every user?')
    expect(sent).toContain('Providers must verify the age of every user.')
    expect(sent).not.toContain('Profiling of children')
    expect(result.review).toEqual({ status: 'reviewed', answeredBy: 'claude-sonnet-5-5', checked: 1, split: 0, splitInto: 0, severitiesChanged: 0, ignored: 0 })
  })

  it('splits a joined check into parts that keep its quote', async () => {
    const parts = [
      { itemName: 'Age check at sign-up', text: 'Does the service check age at sign-up?', helpText: '1. Sign up.' },
      { itemName: 'Age check for existing users', text: 'Does the service check the age of existing users?', helpText: '1. Log in.' },
    ]
    fake.queue(first([harmful()]), reviewed([{ n: 1, split: parts }]))
    const result = await run()
    expect(result.items.map((i) => [i.text, i.itemCode, i.category])).toEqual([
      ['Does the service check age at sign-up?', '1.1', 'Age assurance'],
      ['Does the service check the age of existing users?', '1.2', 'Age assurance'],
    ])
    for (const i of result.items) expect(i).toMatchObject({ quoteFound: true, severity: 'critical', reference: 'Article 5' })
    expect(result.review).toMatchObject({ status: 'reviewed', split: 1, splitInto: 2, ignored: 0 })
  })

  it('corrects the facts and works severity out again', async () => {
    fake.queue(first([harmful()]), reviewed([{ n: 1, directHarm: false }]))
    const result = await run()
    expect(result.items[0]).toMatchObject({ severity: 'major', directHarm: false })
    expect(result.review).toMatchObject({ severitiesChanged: 1 })
  })

  it("adds both requests' tokens and cost, and logs both calls under extraction", async () => {
    fake.queue(first([item()], { inputTokens: 53_000, outputTokens: 21_000 }), reviewed([], { inputTokens: 15_000, outputTokens: 20_000 }))
    const result = await run()
    expect(result.inputTokens).toBe(68_000)
    expect(result.outputTokens).toBe(41_000)
    expect(result.costUsd).toBe(0.546)
    const rows = getAiUsage().filter((r) => r.feature === 'extraction')
    expect(rows.map((r) => [r.calls, r.inputTokens, r.outputTokens])).toEqual([[2, 68_000, 41_000]])
  })

  it('keeps the first draft when the review is refused for credit', async () => {
    fake.queue(first([harmful()], { inputTokens: 53_000, outputTokens: 21_000 }), CREDIT())
    const result = await run()
    expect(result.items.map((i) => [i.text, i.severity])).toEqual([['Does the service verify the age of every user?', 'critical']])
    expect(result.review).toEqual({ status: 'not_reviewed', reason: 'credit' })
    expect(result.inputTokens).toBe(53_000)
    expect(result.outputTokens).toBe(21_000)
  })

  it('keeps the first draft when the review is cut short, and counts its tokens', async () => {
    fake.queue(
      first([harmful()], { inputTokens: 53_000, outputTokens: 21_000 }),
      reviewed([{ n: 1, directHarm: false }], { stopReason: 'max_tokens', inputTokens: 15_000, outputTokens: 64_000 }),
    )
    const result = await run()
    expect(result.items[0].severity).toBe('critical')
    expect(result.review).toEqual({ status: 'not_reviewed', reason: 'cut_short' })
    expect(result.inputTokens).toBe(68_000)
    expect(result.outputTokens).toBe(85_000)
  })

  it('keeps the first draft when the review reply cannot be read', async () => {
    fake.queue(first([harmful()]), streamReply('no json here'))
    const result = await run()
    expect(result.items[0].severity).toBe('critical')
    expect(result.review).toEqual({ status: 'not_reviewed', reason: 'unreadable' })
  })

  it('makes no review request when the first reply has no checks', async () => {
    fake.answer(first([]))
    const result = await run()
    expect(fake.bodies).toHaveLength(1)
    expect(result.review).toEqual({ status: 'reviewed', answeredBy: null, checked: 0, split: 0, splitInto: 0, severitiesChanged: 0, ignored: 0 })
  })

  it('counts malformed changes as not applied', async () => {
    fake.queue(first([harmful()]), reviewed([{ n: 'one' }, { n: 5, level: 'recommendation' }, { n: 1, directHarm: false }]))
    const result = await run()
    expect(result.review).toMatchObject({ status: 'reviewed', severitiesChanged: 1, ignored: 2 })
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
