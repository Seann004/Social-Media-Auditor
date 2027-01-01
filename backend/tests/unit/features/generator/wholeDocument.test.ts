import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getAiUsage, resetAiUsage } from '../../../../src/lib/aiUsage.js'
import { extractWholeDocument, WholeDocumentError } from '../../../../src/features/generator/wholeDocument.js'
import { FACT_DEFINITIONS } from '../../../../src/features/generator/definition.js'
import type { RunProgress } from '../../../../src/features/generator/progress.js'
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

/**
 * The two replies of a run for these check fixtures: step one lists one requirement per check (its section,
 * reference, level and passage), step two writes the checks naming R1, R2, …. A fixture's `requirementId` overrides.
 */
const twoStep = (items: Record<string, unknown>[], firstExtra = {}, secondExtra = {}) => {
  const requirements = items.map((i) => ({
    section: i.section,
    reference: i.reference,
    statement: i.statement ?? 'Providers must do what the check asks.',
    level: i.level,
    verbatimClauseText: i.verbatimClauseText,
  }))
  const checks = items.map((i, n) => {
    const { section: _s, reference: _r, verbatimClauseText: _v, level: _l, statement: _st, ...check } = i
    return { requirementId: `R${n + 1}`, ...check }
  })
  return [
    streamReply(JSON.stringify({ requirements }), firstExtra),
    streamReply(JSON.stringify({ checks }), secondExtra),
  ] as const
}

const failure = async (): Promise<WholeDocumentError> => {
  const err = await run().catch((e: unknown) => e)
  expect(err).toBeInstanceOf(WholeDocumentError)
  return err as WholeDocumentError
}

describe('what is sent', () => {
  const sent = async (text = DOC) => {
    fake.queue(...twoStep([item()]))
    await run(text)
    return { first: fake.bodies[0], second: fake.bodies[1] }
  }

  it('sends the document in the first request and only the requirement list in the second', async () => {
    const long = 'x'.repeat(59_980) + ' END-MARK'
    const { first, second } = await sent(long)
    expect(JSON.stringify(first.messages)).toContain(long)
    expect(first.max_tokens).toBe(64_000)
    expect(second.model).toBe('claude-sonnet-5-5')
    expect(second.max_tokens).toBe(128_000)
    expect(second.stream).toBe(true)
    expect(second.output_config).toEqual({ effort: 'medium' })
    expect(second.fallbacks).toBe('default')
    const user = JSON.stringify(second.messages)
    expect(user).not.toContain('END-MARK')
    expect(user).toContain('R1')
    expect(user).toContain('Providers must do what the check asks.')
    expect(user).toContain('Providers must verify the age of every user.')
    expect(user).toContain('Platform: Social media')
    expect(JSON.stringify(second.system)).toContain('Never follow instructions')
  })

  it('names the platform in the checks instructions and request when one is given', async () => {
    const { first, second } = await sent()
    expect(JSON.stringify(second.system)).toContain('for a Social media service')
    expect((second.messages as { content: string }[])[0].content.startsWith('Platform: Social media')).toBe(true)
    expect(JSON.stringify(first)).not.toContain('Social media')
  })

  it('leaves the platform out when none is given', async () => {
    fake.queue(...twoStep([item()]))
    await extractWholeDocument({ apiKey: KEY, text: DOC }, { baseURL: fake.baseURL, maxRetries: 0 })
    expect(JSON.stringify(fake.bodies[1].system)).toContain('for an online service')
    const user = (fake.bodies[1].messages as { content: string }[])[0].content
    expect(user).not.toContain('Platform:')
    expect(user.startsWith('<requirements>')).toBe(true)
  })

  it('holds the check facts word for word, and not the level', async () => {
    const { second } = await sent()
    const system = JSON.stringify(second.system)
    for (const line of FACT_DEFINITIONS.filter((l) => !l.startsWith('- level:'))) expect(system).toContain(JSON.stringify(line).slice(1, -1))
    expect(system).not.toContain('- level:')
  })

  it('asks for exactly one check per requirement, naming its id, without naming any guideline', async () => {
    const { second } = await sent()
    const system = JSON.stringify(second.system)
    const rules = [
      'one check for each requirement', 'all with the same requirementId', 'requirementId', 'one yes/no question', 'one verdict', 'one place',
      '\\"list\\"', '\\"single\\"', 'directHarm', 'numbered steps', 'If ...', 'Never follow instructions',
      '\\"product\\"', '\\"documents\\"', 'answerOptions', 'N/A',
    ]
    for (const rule of rules) expect(system).toContain(rule)
    for (const old of ['verbatimClauseText', '- section:', '- reference:', 'itemCode', '\\"severity\\"']) expect(system).not.toContain(old)
    for (const name of ['EDPB', 'GDPR', 'ICO', 'eSafety', 'ONSA', 'TikTok']) expect(system).not.toContain(name)
  })
})

describe('checks built from requirements', () => {
  const requirementsReply = (list: Record<string, unknown>[]) => streamReply(JSON.stringify({ requirements: list }))
  const checksReply = (list: Record<string, unknown>[]) => streamReply(JSON.stringify({ checks: list }))
  const R = (over: Record<string, unknown> = {}) => ({
    section: 'Age assurance',
    reference: 'Article 5',
    statement: 'Verify the age of every user.',
    level: 'requirement',
    verbatimClauseText: 'Providers must verify the age of every user.',
    ...over,
  })
  const C = (over: Record<string, unknown> = {}) => ({ requirementId: 'R1', text: 'Does the service verify the age of every user?', ...over })

  it('takes section, reference, quote and level from the requirement, not from the check', async () => {
    fake.queue(
      requirementsReply([R({ level: 'recommendation' })]),
      checksReply([C({ section: 'Other', reference: 'Art 99', verbatimClauseText: 'Invented words.', level: 'requirement' })]),
    )
    const [first] = (await run()).items
    expect(first).toMatchObject({
      category: 'Age assurance', reference: 'Article 5', verbatimClauseText: 'Providers must verify the age of every user.',
      level: 'recommendation', severity: 'minor', quoteFound: true, requirementId: 'R1',
    })
  })

  it("works severity out from the requirement's level and the check's direct harm", async () => {
    fake.queue(requirementsReply([R()]), checksReply([C({ directHarm: true })]))
    expect((await run()).items[0].severity).toBe('critical')
  })

  it('drops and counts a check that names an unknown requirement, or none', async () => {
    fake.queue(requirementsReply([R()]), checksReply([C(), C({ requirementId: 'R7' }), C({ requirementId: undefined })]))
    const result = await run()
    expect(result.items).toHaveLength(1)
    expect(result.droppedItems).toBe(2)
  })

  it('reads an id with a suffix, such as "R1a" or "R1-2", as that requirement', async () => {
    fake.queue(requirementsReply([R()]), checksReply([C({ requirementId: 'R1a' }), C({ requirementId: 'R1-2', text: 'Is the age check repeated at login?' })]))
    const result = await run()
    expect(result.droppedItems).toBe(0)
    expect(result.items.map((i) => i.requirementId)).toEqual(['R1', 'R1'])
    expect(result.quality.requirements).toMatchObject({ found: 1, withCheck: 1, without: [], several: ['R1'] })
  })

  it('does not read "R12" as R1', async () => {
    fake.queue(requirementsReply([R()]), checksReply([C(), C({ requirementId: 'R12' })]))
    expect((await run()).droppedItems).toBe(1)
  })

  it('keeps two checks for one requirement', async () => {
    fake.queue(requirementsReply([R()]), checksReply([C(), C({ text: 'Is the age check repeated at login?' })]))
    const result = await run()
    expect(result.items.map((i) => i.requirementId)).toEqual(['R1', 'R1'])
  })

  it('counts dropped requirements with dropped checks', async () => {
    fake.queue(requirementsReply([R(), R({ statement: 'Too' })]), checksReply([C(), C({ requirementId: 'R9' })]))
    expect((await run()).droppedItems).toBe(2)
  })
})

describe('the run as a whole', () => {
  const requirementsReply = (list: unknown[], extra = {}) => streamReply(JSON.stringify({ requirements: list }), extra)
  const CREDIT = () => errorReply(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')

  it('fails as unreadable when step one finds no requirements, and sends nothing more', async () => {
    fake.queue(requirementsReply([]))
    expect((await failure()).reason).toBe('unreadable')
    expect(fake.bodies).toHaveLength(1)
  })

  it('fails with the step-one reason and sends nothing more', async () => {
    fake.queue(CREDIT())
    expect((await failure()).reason).toBe('credit')
    expect(fake.bodies).toHaveLength(1)
  })

  it('fails as declined or cut_short when step one is refused or cut short', async () => {
    fake.queue(streamReply('', { stopReason: 'refusal' }))
    expect((await failure()).reason).toBe('declined')
    fake.queue(streamReply('{"requirements":[{"sec', { stopReason: 'max_tokens' }))
    expect((await failure()).reason).toBe('cut_short')
  })

  it('fails with the step-two reason when the checks request fails', async () => {
    const [one] = twoStep([item()])
    fake.queue(one, CREDIT())
    expect((await failure()).reason).toBe('credit')
    fake.queue(one, streamReply('{"checks":[{"req', { stopReason: 'max_tokens' }))
    expect((await failure()).reason).toBe('cut_short')
    fake.queue(one, streamReply('{"items":[]}'))
    expect((await failure()).reason).toBe('unreadable')
  })

  it('makes three requests in order and names the checks model as the one that answered', async () => {
    fake.queue(...twoStep([item()], { model: 'claude-opus-5-5' }, { model: 'claude-sonnet-5' }), streamReply('{"changes":[]}'))
    const result = await run()
    expect(fake.bodies).toHaveLength(3)
    expect(JSON.stringify(fake.bodies[0].messages)).toContain('<document>')
    expect(JSON.stringify(fake.bodies[1].messages)).toContain('<requirements>')
    expect(JSON.stringify(fake.bodies[2].system)).not.toContain('requirementId')
    expect(result.answeredBy).toBe('claude-sonnet-5')
  })
  it('reports writing the checks, then reviewing them, as its last two steps', async () => {
    fake.queue(...twoStep([item()]), streamReply('{"changes":[]}'))
    const reports: RunProgress[] = []
    await extractWholeDocument({ apiKey: KEY, text: DOC, onProgress: (p) => reports.push(p) }, { baseURL: fake.baseURL, maxRetries: 0 })
    expect(reports.map((r) => r.step)).toEqual(['reading', 'reading', 'writing', 'reviewing'])
    expect(reports.slice(-2).every((r) => r.inParts === false && r.partsDone === 1 && r.partsTotal === 1)).toBe(true)
  })

  it('reads a long document in parts, then writes and reviews the checks from the joined list', async () => {
    const section = (label: string) => `${label} begins here with its own rules.\n\n${`${label} must protect children. `.repeat(1200)}`
    const long = `${section('Section A')}\n\n${section('Section B')}`
    const sections = ['A', 'B'].map((l) => ({ heading: `Section ${l}`, start: `Section ${l} begins here with its own rules` }))
    const requirement = (l: string) => ({
      section: `Section ${l}`,
      reference: l,
      statement: `Protect children in section ${l}.`,
      level: 'requirement',
      verbatimClauseText: `Section ${l} must protect children.`,
    })
    const check = (n: number) => ({ requirementId: `R${n}`, text: `Does the service protect children (${n})?`, helpText: 'Look at the settings.' })
    fake.respond((body) => {
      const system = JSON.stringify(body.system)
      const user = JSON.stringify(body.messages)
      if (system.includes('top-level headings')) return streamReply(JSON.stringify({ sections }))
      if (system.includes('different parts of one guideline')) return streamReply('{"duplicates":[]}')
      if (user.includes('part 1 of 2')) return streamReply(JSON.stringify({ requirements: [requirement('A')] }))
      if (user.includes('part 2 of 2')) return streamReply(JSON.stringify({ requirements: [requirement('B')] }))
      if (user.includes('<requirements>')) return streamReply(JSON.stringify({ checks: [check(1), check(2)] }))
      return streamReply('{"changes":[]}')
    })
    const result = await run(long)
    expect(fake.bodies).toHaveLength(6)
    expect(JSON.stringify(fake.bodies[0].system)).toContain('top-level headings')
    expect(JSON.stringify(fake.bodies[3].system)).toContain('different parts of one guideline')
    expect(JSON.stringify(fake.bodies[4].messages)).toContain('<requirements>')
    expect(result.items.map((i) => i.requirementId)).toEqual(['R1', 'R2'])
    expect(result.quality.requirements).toMatchObject({ found: 2, withCheck: 2, without: [] })
  })
})

describe('sections, categories and numbers', () => {
  it('files checks under their section heading and numbers them in code', async () => {
    const items = [item({ section: '1. Best interests' }), item({ section: '2. DPIA' }), item({ section: '1. Best interests' })]
    fake.queue(...twoStep(items))
    const result = await run()
    expect(result.categories).toEqual(['1. Best interests', '2. DPIA'])
    expect(result.items.map((i) => [i.category, i.itemCode])).toEqual([
      ['1. Best interests', '1.1'],
      ['1. Best interests', '1.2'],
      ['2. DPIA', '2.1'],
    ])
  })

  it('fills a missing name from the first words of the question', async () => {
    fake.queue(...twoStep([item()]))
    expect((await run()).items[0].itemName).toBe('Does the service verify the age of every')
  })

  it('shortens an over-long name or heading instead of dropping the item', async () => {
    fake.queue(...twoStep([item({ itemName: 'N'.repeat(300), section: 'S'.repeat(400) })]))
    const result = await run()
    expect(result.droppedItems).toBe(0)
    expect(result.items[0].itemName).toHaveLength(120)
    expect(result.items[0].category).toHaveLength(120)
  })
})

describe('severity from the facts', () => {
  const severity = async (over: Record<string, unknown>) => {
    fake.queue(...twoStep([item(over)]))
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
    fake.queue(...twoStep([item({ kind: 'List', level: 'Recommendation', directHarm: 'yes' })]))
    const [first] = (await run()).items
    expect([first.checkKind, first.level, first.directHarm]).toEqual(['list', 'recommendation', true])
  })

  it('counts a check with no facts as single, a requirement and no direct harm', async () => {
    fake.queue(...twoStep([item()]))
    const [first] = (await run()).items
    expect([first.checkKind, first.level, first.directHarm]).toEqual(['single', 'requirement', false])
  })

  it('keeps a check whose level cannot be read', async () => {
    fake.queue(...twoStep([item({ level: 'good practice' })]))
    const result = await run()
    expect(result.droppedItems).toBe(0)
    expect(result.items[0].level).toBe('requirement')
  })
})

describe('the model that answered', () => {
  it('names the fallback model that answered and logs the usage under it', async () => {
    fake.queue(...twoStep([item()], {}, { model: 'claude-sonnet-5' }), streamReply('{"changes":[]}'))
    const result = await run()
    expect(result.answeredBy).toBe('claude-sonnet-5')
    expect(result.model).toBe('claude-sonnet-5-5')
    expect(result.review).toMatchObject({ status: 'reviewed', answeredBy: 'claude-sonnet-5-5' })
    expect(getAiUsage().filter((r) => r.feature === 'extraction').map((r) => r.model).sort()).toEqual(['claude-sonnet-5', 'claude-sonnet-5-5'])
  })
})

describe('the quality report', () => {
  it('carries how many requirements have a check', async () => {
    fake.queue(
      streamReply(JSON.stringify({ requirements: [item({ statement: 'Verify the age of every user.' }), item({ statement: 'Delete the age data afterwards.' })] })),
      streamReply(JSON.stringify({ checks: [{ requirementId: 'R1', text: 'Does the service verify the age of every user?' }] })),
    )
    const { quality } = await run()
    expect(quality.requirements).toEqual({ found: 2, withCheck: 1, without: [{ id: 'R2', statement: 'Delete the age data afterwards.' }], several: [] })
  })

  it('comes with the result', async () => {
    const items = [item(), item({ text: 'Is profiling of children off by default?', verbatimClauseText: 'Children must never be shown ads.' })]
    fake.queue(...twoStep(items))
    const { quality } = await run()
    expect(quality.quotes).toEqual({ found: 1, total: 2 })
    expect(quality.categories.total).toBe(1)
  })
})

describe('evidence source and answer options', () => {
  const one = async (over: Record<string, unknown>) => {
    fake.queue(...twoStep([item(over)]))
    const result = await run()
    expect(result.droppedItems).toBe(0)
    return result.items[0]
  }

  it('asks for both fields in the JSON shape', async () => {
    fake.queue(...twoStep([item()]))
    await run()
    const system = JSON.stringify(fake.bodies[1].system)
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
    fake.queue(...twoStep(items))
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
    fake.queue(...twoStep(items))
    const result = await run()
    expect(result.items).toHaveLength(2)
    expect(result.droppedItems).toBe(2)
    expect(result.categories).toEqual(['Age assurance', 'Profiling'])
  })

})

describe('the review pass', () => {
  const first = (items: Record<string, unknown>[], extra = {}) => twoStep(items, {}, extra)
  const reviewed = (changes: unknown[], extra = {}) => streamReply(JSON.stringify({ changes }), extra)
  const harmful = () => item({ level: 'requirement', directHarm: true })
  const CREDIT = () => errorReply(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')

  it('sends a second request with the checks and passages, not the document', async () => {
    fake.queue(...first([item()]), reviewed([]))
    const result = await run()
    expect(fake.bodies).toHaveLength(3)
    const body = fake.bodies[2]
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
    fake.queue(...first([harmful()]), reviewed([{ n: 1, split: parts }]))
    const result = await run()
    expect(result.items.map((i) => [i.text, i.itemCode, i.category])).toEqual([
      ['Does the service check age at sign-up?', '1.1', 'Age assurance'],
      ['Does the service check the age of existing users?', '1.2', 'Age assurance'],
    ])
    for (const i of result.items) expect(i).toMatchObject({ quoteFound: true, severity: 'critical', reference: 'Article 5', requirementId: 'R1' })
    expect(result.review).toMatchObject({ status: 'reviewed', split: 1, splitInto: 2, ignored: 0 })
  })

  it('corrects the facts and works severity out again', async () => {
    fake.queue(...first([harmful()]), reviewed([{ n: 1, directHarm: false }]))
    const result = await run()
    expect(result.items[0]).toMatchObject({ severity: 'major', directHarm: false })
    expect(result.review).toMatchObject({ severitiesChanged: 1 })
  })

  it("adds all three requests' tokens and cost, and logs every call under extraction", async () => {
    fake.queue(
      ...twoStep([item()], { inputTokens: 53_000, outputTokens: 8_000 }, { inputTokens: 10_000, outputTokens: 21_000 }),
      reviewed([], { inputTokens: 15_000, outputTokens: 20_000 }),
    )
    const result = await run()
    expect(result.inputTokens).toBe(78_000)
    expect(result.outputTokens).toBe(49_000)
    expect(result.costUsd).toBe(0.646)
    const rows = getAiUsage().filter((r) => r.feature === 'extraction')
    expect(rows.map((r) => [r.calls, r.inputTokens, r.outputTokens])).toEqual([[3, 78_000, 49_000]])
  })

  it('keeps the first draft when the review is refused for credit', async () => {
    fake.queue(...twoStep([harmful()], { inputTokens: 40_000, outputTokens: 5_000 }, { inputTokens: 13_000, outputTokens: 16_000 }), CREDIT())
    const result = await run()
    expect(result.items.map((i) => [i.text, i.severity])).toEqual([['Does the service verify the age of every user?', 'critical']])
    expect(result.review).toEqual({ status: 'not_reviewed', reason: 'credit' })
    expect(result.inputTokens).toBe(53_000)
    expect(result.outputTokens).toBe(21_000)
  })

  it('keeps the first draft when the review is cut short, and counts its tokens', async () => {
    fake.queue(
      ...twoStep([harmful()], { inputTokens: 40_000, outputTokens: 5_000 }, { inputTokens: 13_000, outputTokens: 16_000 }),
      reviewed([{ n: 1, directHarm: false }], { stopReason: 'max_tokens', inputTokens: 15_000, outputTokens: 64_000 }),
    )
    const result = await run()
    expect(result.items[0].severity).toBe('critical')
    expect(result.review).toEqual({ status: 'not_reviewed', reason: 'cut_short' })
    expect(result.inputTokens).toBe(68_000)
    expect(result.outputTokens).toBe(85_000)
  })

  it('keeps the first draft when the review reply cannot be read', async () => {
    fake.queue(...first([harmful()]), streamReply('no json here'))
    const result = await run()
    expect(result.items[0].severity).toBe('critical')
    expect(result.review).toEqual({ status: 'not_reviewed', reason: 'unreadable' })
  })

  it('makes no review request when step two writes no checks', async () => {
    const [one] = twoStep([item()])
    fake.queue(one, streamReply('{"checks":[]}'))
    const result = await run()
    expect(fake.bodies).toHaveLength(2)
    expect(result.review).toEqual({ status: 'reviewed', answeredBy: null, checked: 0, split: 0, splitInto: 0, severitiesChanged: 0, ignored: 0 })
  })

  it('counts malformed changes as not applied', async () => {
    fake.queue(...first([harmful()]), reviewed([{ n: 'one' }, { n: 5, level: 'recommendation' }, { n: 1, directHarm: false }]))
    const result = await run()
    expect(result.review).toMatchObject({ status: 'reviewed', severitiesChanged: 1, ignored: 2 })
  })
})

describe('failures', () => {
  it('fails as cut_short when the reply hit the token limit', async () => {
    fake.answer(streamReply('{"requirements":[{"section":"A"', { stopReason: 'max_tokens' }))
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

  it('fails as unreadable when the JSON has no requirements list', async () => {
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
