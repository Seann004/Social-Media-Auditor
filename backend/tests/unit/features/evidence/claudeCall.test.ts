import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as aiUsage from '../../../../src/lib/aiUsage.js'
import { callClaudeJson, ClaudeLimitError, parseJsonReply } from '../../../../src/features/evidence/claudeCall.js'

/**
 * The Claude call against a fake Messages endpoint on this machine: what is sent, how the reply is read,
 * and how failures come out. No request leaves the machine and nothing is paid for.
 */
const KEY = 'sk-ant-test-key-never-shown-0000'
const MODEL = 'claude-sonnet-5-5'

interface Seen {
  body: Record<string, unknown>
  headers: IncomingMessage['headers']
}

type Answer = (seen: Seen) => { status: number; body: unknown }

let server: Server
let baseURL: string
let seen: Seen[]
let answer: Answer

function reply(text: string, extra: Record<string, unknown> = {}): { status: number; body: unknown } {
  return {
    status: 200,
    body: {
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model: MODEL,
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 },
      ...extra,
    },
  }
}

function error(status: number, type: string, message: string): { status: number; body: unknown } {
  return { status, body: { type: 'error', error: { type, message } } }
}

beforeEach(async () => {
  seen = []
  answer = () => reply('{"ok":true}')
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      const entry = { body: JSON.parse(raw || '{}') as Record<string, unknown>, headers: req.headers }
      seen.push(entry)
      const { status, body } = answer(entry)
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  vi.restoreAllMocks()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const call = (over: Partial<Parameters<typeof callClaudeJson>[0]> = {}, maxRetries = 0) =>
  callClaudeJson({ apiKey: KEY, model: MODEL, system: 'Answer in JSON.', user: 'Question', maxTokens: 800, ...over }, { baseURL, maxRetries })

describe('reading the reply', () => {
  it('reads a plain JSON reply', async () => {
    answer = () => reply('{"a":1}')
    expect((await call()).content).toEqual({ a: 1 })
  })

  it('finds JSON inside a code block after an opening sentence', async () => {
    answer = () => reply('Here is the answer:\n```json\n{"a":1}\n```')
    expect((await call()).content).toEqual({ a: 1 })
  })

  it('counts a reply with no JSON as unreadable', async () => {
    answer = () => reply('I could not decide.')
    expect((await call()).content).toBeNull()
  })

  it('counts a declined request as unreadable, not a crash', async () => {
    answer = () => reply('', { content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: null, explanation: null } })
    expect((await call()).content).toBeNull()
  })

  it('parseJsonReply leaves text with no object as null', () => {
    expect(parseJsonReply('no braces here')).toBeNull()
    expect(parseJsonReply('{ broken')).toBeNull()
  })
})

describe('what is sent', () => {
  it('names the model, caches the instructions, asks low effort, turns the fallback on and sends no temperature', async () => {
    await call()
    const { body, headers } = seen[0] as Seen
    expect(body.model).toBe(MODEL)
    expect(body.system).toEqual([{ type: 'text', text: 'Answer in JSON.', cache_control: { type: 'ephemeral' } }])
    expect(body.output_config).toEqual({ effort: 'low' })
    expect(body.fallbacks).toBe('default')
    expect(String(headers['anthropic-beta'])).toContain('server-side-fallback-2026-07-01')
    expect(body).not.toHaveProperty('temperature')
    expect(body.messages).toEqual([{ role: 'user', content: 'Question' }])
  })

  it("gives the reply limit the caller's tokens plus room for thinking", async () => {
    await call({ maxTokens: 800 })
    expect((seen[0] as Seen).body.max_tokens).toBe(4_800)
  })
})

describe('sending text and pictures', () => {
  it('sends them as blocks in the order given, and marks only the text to reuse', async () => {
    await call({
      user: [
        { type: 'text', text: 'Every page', cache: true },
        { type: 'image', mediaType: 'image/png', data: 'aGVsbG8=' },
        { type: 'text', text: 'The question' },
      ],
    })
    expect((seen[0] as Seen).body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Every page', cache_control: { type: 'ephemeral' } },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } },
          { type: 'text', text: 'The question' },
        ],
      },
    ])
  })
})

describe('counting cost', () => {
  it('keeps text marked for an hour that long, with the instructions before it, and counts storing it at twice', async () => {
    answer = () => reply('{"ok":true}', { usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 500, cache_creation: { ephemeral_1h_input_tokens: 400, ephemeral_5m_input_tokens: 100 } } })
    const result = await call({ user: [{ type: 'text', text: 'Every page', cache: 'hour' }, { type: 'text', text: 'New pages', cache: true }] })
    const hour = { type: 'ephemeral', ttl: '1h' }
    expect((seen[0] as Seen).body.system).toEqual([expect.objectContaining({ cache_control: hour })])
    expect((seen[0] as Seen).body.messages[0].content.map((b: { cache_control: unknown }) => b.cache_control)).toEqual([hour, { type: 'ephemeral' }])
    expect(result.costTokens).toBe(10 + 100 + 800 + 125)
  })

  it('counts a written word as five read ones, reused text at a twentieth and text stored for reuse at one and a quarter', async () => {
    answer = () => reply('{"ok":true}', { usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 1_000, cache_creation_input_tokens: 400 } })
    const result = await call()
    expect(result.costTokens).toBe(10 + 100 + 50 + 500)
    expect(result.tokens).toBe(1_430)
  })

  it('adds fresh, cached and output tokens, and logs input and output', async () => {
    const record = vi.spyOn(aiUsage, 'recordAiUsage')
    const result = await call()
    expect(result.tokens).toBe(170)
    expect(record).toHaveBeenCalledWith('evidence', MODEL, { prompt_tokens: 150, completion_tokens: 20, total_tokens: 170 })
  })
})

describe('failures', () => {
  it('a used-up credit balance is a credit limit error that does not show the key', async () => {
    answer = () => error(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')
    const err = await call().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ClaudeLimitError)
    expect((err as ClaudeLimitError).reason).toBe('credit')
    expect(String((err as Error).message)).not.toContain(KEY)
  })

  it('a rate limit that never lifts is a rate limit error once the retries are spent', async () => {
    answer = () => error(429, 'rate_limit_error', 'Too many requests')
    const err = await call({}, 1).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ClaudeLimitError)
    expect((err as ClaudeLimitError).reason).toBe('rate')
    expect(seen.length).toBe(2)
  })

  it('any other error gives the status only', async () => {
    answer = () => error(500, 'api_error', `secret detail ${KEY}`)
    const err = (await call().catch((e: unknown) => e)) as Error
    expect(err).not.toBeInstanceOf(ClaudeLimitError)
    expect(err.message).toBe('Claude request failed with status 500')
  })

  it('a stopped run ends the call at once', async () => {
    answer = () => reply('{"a":1}')
    const controller = new AbortController()
    controller.abort(new Error('run stopped'))
    await expect(call({ signal: controller.signal })).rejects.toThrow()
  })
})
