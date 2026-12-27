import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLAIM_CHECK_MAX_OUTPUT_TOKENS, unconfirmedClaim, verifyClaim } from '../../../../src/features/evidence/claimCheck.js'

const ITEM = { id: 'i1', guidelineId: 'g1', category: 'Privacy', name: null, text: 'Is the account private?', helpText: null }
const fetchMock = vi.fn()

const reply = (content: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { total_tokens: 42 } }), { status: 200 })

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const run = () => verifyClaim({ item: ITEM, claim: 'yes', quotes: ['Your account is private.'], apiKey: 'k', model: 'openai/gpt-oss-120b' })

describe('verifyClaim', () => {
  it('is supported only on a "supports" verdict, and counts the tokens', async () => {
    fetchMock.mockResolvedValueOnce(reply({ verdict: 'supports' }))
    expect(await run()).toEqual({ supported: true, tokensUsed: 42 })
  })

  it.each(['not_shown', 'contradicts'])('is not supported on "%s"', async (verdict) => {
    fetchMock.mockResolvedValueOnce(reply({ verdict }))
    expect((await run()).supported).toBe(false)
  })

  it('lets the first answer stand when the reply is unreadable', async () => {
    fetchMock.mockResolvedValueOnce(reply({ something: 'else' }))
    expect((await run()).supported).toBe(true)
  })

  it('says that the reply was unreadable, as that is no agreement', async () => {
    fetchMock.mockResolvedValueOnce(reply({ something: 'else' }))
    expect(await run()).toEqual({ supported: true, isUnread: true, tokensUsed: 42 })
  })

  it('sends only the claim and quotes, with a small reply cap', async () => {
    fetchMock.mockResolvedValueOnce(reply({ verdict: 'supports' }))
    await run()
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.max_tokens).toBe(CLAIM_CHECK_MAX_OUTPUT_TOKENS)
    expect(JSON.parse(body.messages[1].content)).toEqual({ item: { name: null, text: ITEM.text }, claim: 'yes', quotes: ['Your account is private.'] })
  })
})

describe('unconfirmedClaim', () => {
  const base = { itemId: 'i1', reason: 'Because.', quotes: [{ passageId: 'p1', text: 'Your account is private.' }], evidenceSufficient: true, conflicting: false, webAssessable: true, confidence: 'high' as const, notFoundAfterSearch: false }

  it('keeps a doubted "yes" with its quotes and reason, at low confidence, marked', () => {
    const input = { ...base, suggestedResult: 'yes' as const }
    const out = unconfirmedClaim(input)
    expect(out).toMatchObject({ suggestedResult: 'yes', reason: 'Because.', quotes: base.quotes, confidence: 'low', secondCheckUnconfirmed: true })
  })

  it('keeps a doubted "no" the same way', () => {
    const out = unconfirmedClaim({ ...base, suggestedResult: 'no' })
    expect(out).toMatchObject({ suggestedResult: 'no', confidence: 'low', secondCheckUnconfirmed: true })
  })

  it('returns a new copy and leaves the original unchanged', () => {
    const input = { ...base, suggestedResult: 'yes' as const }
    const out = unconfirmedClaim(input)
    expect(out).not.toBe(input)
    expect(input.confidence).toBe('high')
    expect(input).not.toHaveProperty('secondCheckUnconfirmed')
  })
})

describe('verifyClaim: reading "no" as the answer to the item', () => {
  const sent = async (input: Partial<Parameters<typeof verifyClaim>[0]> = {}) => {
    fetchMock.mockResolvedValueOnce(reply({ verdict: 'supports' }))
    await verifyClaim({ item: ITEM, claim: 'no', quotes: ['Settings: Account, Privacy, Notifications'], apiKey: 'k', model: 'openai/gpt-oss-120b', ...input })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    return { system: body.messages[0].content as string, user: JSON.parse(body.messages[1].content) }
  }

  it('the instructions read yes and no as the answer to the item as written', async () => {
    const { system } = await sent()
    expect(system).toContain('answer to the item as written')
    expect(system).not.toContain('does not meet')
  })

  it('sends notFound true and explains it when the answer rests on a search', async () => {
    const { system, user } = await sent({ notFound: true })
    expect(user.notFound).toBe(true)
    expect(system).toMatch(/notFound/)
  })

  it('describes notFound as the answer resting on the feature not being found, for a "no" or a "yes, it is off"', async () => {
    const { system } = await sent({ notFound: true })
    expect(system).toMatch(/the claim rests on the feature not being found/)
    expect(system).toMatch(/"no" for an item asking whether it exists, or "yes" for an item asking whether it is off or not offered/)
  })

  it('leaves notFound out otherwise', async () => {
    const { user } = await sent()
    expect(user).not.toHaveProperty('notFound')
  })
})

describe('verifyClaim: the test account a quote came from', () => {
  const TEEN = { label: 'Teen 15', ageGroup: 'under_18' as const, age: 15, untouched: true }
  const sent = async (quotes: Parameters<typeof verifyClaim>[0]['quotes']) => {
    fetchMock.mockResolvedValueOnce(reply({ verdict: 'supports' }))
    await verifyClaim({ item: ITEM, claim: 'yes', quotes, apiKey: 'k', model: 'openai/gpt-oss-120b' })
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    return { system: body.messages[0].content as string, user: JSON.parse(body.messages[1].content) }
  }

  it("sends a quote's account with it, and plain text for a quote without one", async () => {
    const { user } = await sent([{ text: 'Private account [on]', account: TEEN }, 'Help text'])
    expect(user.quotes).toEqual([{ text: 'Private account [on]', account: TEEN }, 'Help text'])
  })

  it("cuts an account quote's text to 600 characters like any other, keeping the account whole", async () => {
    const { user } = await sent([{ text: 'x'.repeat(700), account: TEEN }])
    expect(user.quotes[0].text).toHaveLength(600)
    expect(user.quotes[0].account).toEqual(TEEN)
  })

  it('the instructions say an untouched account shows the default for its own age group only', async () => {
    const { system } = await sent(['Help text'])
    expect(system).toMatch(/untouched/)
    expect(system).toMatch(/default for that account's age group/)
    expect(system).toMatch(/nothing about other age groups/)
    expect(system).toMatch(/not marked untouched never shows a default/)
  })
})

describe('verifyClaim: what the answer rests on', () => {
  const askedWith = async (input: Partial<Parameters<typeof verifyClaim>[0]>) => {
    fetchMock.mockResolvedValueOnce(reply({ verdict: 'supports' }))
    await verifyClaim({ item: ITEM, claim: 'no', quotes: ['A quote.'], apiKey: 'k', model: 'openai/gpt-oss-120b', ...input })
    return JSON.parse(JSON.parse(fetchMock.mock.calls[0][1].body).messages[1].content)
  }

  it('is told the finding, and the measured reading age', async () => {
    expect(await askedWith({ rests: { on: 'quote', finding: 'opposite_shown', readingAge: 17 } })).toMatchObject({ rests: { on: 'quote', finding: 'opposite_shown', readingAge: 17 } })
  })

  it('is told every page that was searched, and the whole record of opened settings', async () => {
    const record = `Every settings section found was opened. ${'Privacy, '.repeat(120)}Blocked accounts`
    const sent = await askedWith({ quotes: [record], notFound: true, rests: { on: 'search', finding: 'not_found', searched: ['screen: Privacy', 'help: Teens'] } })
    expect(sent).toMatchObject({ quotes: [record], rests: { on: 'search', searched: ['screen: Privacy', 'help: Teens'] } })
  })

  it('gets the picture an answer rests on', async () => {
    const seen: unknown[] = []
    const ask = async (opts: { user: unknown }) => (seen.push(opts.user), { content: { verdict: 'supports' }, tokens: 9, costTokens: 4 })
    const result = await verifyClaim({ item: ITEM, claim: 'yes', quotes: [], apiKey: 'k', model: 'claude-test', rests: { on: 'picture', finding: 'shown' }, pictures: [Buffer.from('jpg')] }, ask)
    expect(result).toEqual({ supported: true, tokensUsed: 4 })
    expect(seen[0]).toEqual([expect.objectContaining({ type: 'text' }), { type: 'image', mediaType: 'image/jpeg', data: Buffer.from('jpg').toString('base64') }])
  })
})
