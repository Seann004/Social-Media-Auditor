import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNewsSearch, type NewsQuestion } from '../../../../src/features/guidelineTracking/newsSearch.js'

/** Against a fake Messages endpoint on this machine: no request leaves it and nothing is paid for. */
const SOURCE = 'https://news.test/new-code'
const QUESTION: NewsQuestion = { title: 'Children Code', publisher: 'The Regulator', address: 'https://regulator.test/code', have: 'Version 2.1, saved on 2026-01-05', since: '2026-01-05', today: '2026-12-16' }
const found = { newEdition: true, edition: 'Version 3', publishedOn: '2026-11-02', sourceUrl: SOURCE, summary: 'A new edition is out.' }
const results = (url = SOURCE) => [
  { type: 'server_tool_use', id: 'srv_1', name: 'web_search', input: { query: 'x' } },
  { type: 'web_search_tool_result', tool_use_id: 'srv_1', content: [{ type: 'web_search_result', url, title: 'News', encrypted_content: 'e', page_age: null }] },
]
const text = (value: unknown) => ({ type: 'text', text: typeof value === 'string' ? value : `Here it is: ${JSON.stringify(value)}` })

let server: Server
let baseURL: string
let seen: Record<string, any>[]
let answers: { content: unknown[]; stop_reason?: string }[]

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  seen = []
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      seen.push(JSON.parse(raw))
      const answer = answers[Math.min(seen.length, answers.length) - 1]
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 2 }, ...answer }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  vi.restoreAllMocks()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const search = (over: Partial<NewsQuestion> = {}) => createNewsSearch({ CLAUDE_API_KEY: 'sk-test' }, { baseURL, maxRetries: 0 })!({ ...QUESTION, ...over })

describe('the news search', () => {
  it('is not there without a key, or when it is switched off', () => {
    expect(createNewsSearch({})).toBeNull()
    expect(createNewsSearch({ CLAUDE_API_KEY: ' ' })).toBeNull()
    expect(createNewsSearch({ CLAUDE_API_KEY: 'k', GUIDELINE_NEWS_WATCH: 'off' })).toBeNull()
  })
  it('reads search results only: no tool that opens a page is given, and the number of searches is limited', async () => {
    answers = [{ content: [...results(), text(found)] }]
    expect(await search()).toEqual({ edition: 'Version 3', publishedOn: '2026-11-02', sourceUrl: SOURCE, summary: 'A new edition is out.' })
    expect(seen[0].tools).toEqual([{ type: 'web_search_20260318', name: 'web_search', max_uses: 2, allowed_callers: ['direct'] }])
    expect(seen[0].messages[0].content).toContain('Version 2.1, saved on 2026-01-05')
  })
  it('asks for the latest edition, so a shared search serves every edition held here', async () => {
    answers = [{ content: [...results(), text({ newEdition: false })] }]
    await search()
    const system = JSON.stringify(seen[0].system)
    expect(system).toMatch(/latest published, final edition/)
    expect(system).toMatch(/draft, a consultation/)
    expect(system).toMatch(/not sure, answer that there is no new edition/)
    expect(seen[0].messages[0].content).toMatch(/What is the latest published edition of this document, and was it published after 2026-01-05\?/)
  })
  it('counts a revision of the text when the guideline is a set of web pages', async () => {
    answers = [{ content: [...results(), text({ newEdition: false })] }]
    await search()
    await search({ webPages: true })
    expect(seen[0].messages[0].content).not.toMatch(/web pages/)
    expect(seen[1].messages[0].content).toMatch(/set of web pages/)
  })
  it('finds nothing when the AI says so', async () => {
    answers = [{ content: [...results(), text({ newEdition: false })] }]
    expect(await search()).toBeNull()
  })
  it.each([
    ['a source that was not in the results', { ...found, sourceUrl: 'https://made-up.test/' }],
    ['an edition that is not newer', { ...found, publishedOn: '2026-01-05' }],
    ['an edition of the future', { ...found, publishedOn: '2027-03-01' }],
    ['no date', { ...found, publishedOn: null }],
    ['a date that does not exist', { ...found, publishedOn: '2026-02-31' }],
  ])('does not believe %s', async (_what, verdict) => {
    answers = [{ content: [...results(), text(verdict)] }]
    expect(await search()).toBeNull()
  })
  it('takes a month without a day as the end of that month', async () => {
    answers = [{ content: [...results(), text({ ...found, publishedOn: '2026-12' })] }]
    expect((await search())?.publishedOn).toBe('2026-12')
    answers = [{ content: [...results(), text({ ...found, publishedOn: '2025-12' })] }]
    expect(await search()).toBeNull()
  })
  it('goes on with a paused search, and keeps what it found before the pause', async () => {
    answers = [{ content: results(), stop_reason: 'pause_turn' }, { content: [text(found)] }]
    expect((await search())?.sourceUrl).toBe(SOURCE)
    expect(seen[1].messages).toHaveLength(2)
    expect(seen[1].messages[1].role).toBe('assistant')
  })
  it('gives up on a search that keeps pausing', async () => {
    answers = [{ content: results(), stop_reason: 'pause_turn' }]
    await expect(search()).rejects.toThrow(/not finished/)
    expect(seen).toHaveLength(3)
  })
  it.each([
    ['the search itself failed', [{ type: 'web_search_tool_result', tool_use_id: 's', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } }, text({ newEdition: false })], undefined],
    ['nothing was searched', [text({ newEdition: false })], undefined],
    ['the answer is unreadable', [...results(), text('I do not know')], undefined],
    ['the AI declined', [], 'refusal'],
  ])('is an error, not "nothing new", when %s', async (_what, content, stop_reason) => {
    answers = [{ content, ...(stop_reason ? { stop_reason } : {}) }]
    await expect(search()).rejects.toThrow()
  })
})
