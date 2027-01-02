import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAiUsage, resetAiUsage } from '../../../src/lib/aiUsage.js'
import { askMappingModel } from '../../../src/services/mappingAi.js'

vi.mock('../../../src/config/supabase.js', () => ({ supabase: {} }))

/** The matching call against a fake Claude endpoint on this machine. No request leaves it and nothing is paid for. */
const KEY = 'sk-ant-test-key-never-shown-0000'
const ENV = { CLAUDE_API_KEY: KEY }

interface Answer { status: number; body: unknown }

let server: Server
let baseURL: string
let sent: Record<string, any>[]
let answers: Answer[]

const reply = (text: string, usage = { input_tokens: 1200, output_tokens: 300 }): Answer => ({
  status: 200,
  body: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage },
})
const failure = (status: number, type: string, message: string): Answer => ({ status, body: { type: 'error', error: { type, message } } })

const ask = (env: Record<string, string | undefined> = ENV, maxRetries = 0) => askMappingModel('SYS', 'USR', env, { baseURL, maxRetries })

beforeEach(async () => {
  sent = []
  answers = []
  resetAiUsage()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      sent.push(JSON.parse(raw))
      // The last answer repeats.
      const { status, body } = answers.length > 1 ? answers.shift()! : answers[0]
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

describe('askMappingModel', () => {
  it('asks Claude with both prompts and returns its JSON', async () => {
    answers = [reply('{"matches":[1]}')]
    expect(await ask()).toEqual({ matches: [1] })
    expect(sent[0].model).toBe('claude-haiku-5-5')
    expect(sent[0].system[0].text).toBe('SYS')
    expect(sent[0].messages).toEqual([{ role: 'user', content: 'USR' }])
    // Haiku has no backup model to hand a declined request to.
    expect(sent[0]).not.toHaveProperty('fallbacks')
  })

  it('uses MAPPING_CLAUDE_MODEL when it is set', async () => {
    answers = [reply('{"matches":[]}')]
    await ask({ ...ENV, MAPPING_CLAUDE_MODEL: 'claude-sonnet-5-5' })
    expect(sent[0].model).toBe('claude-sonnet-5-5')
    expect(sent[0].fallbacks).toBe('default')
  })

  it('asks for a key when only Groq is set up, without calling anything', async () => {
    await expect(ask({ GROQ_API_KEY: 'x', CLAUDE_API_KEY: '  ' })).rejects.toThrow(/CLAUDE_API_KEY/)
    expect(sent).toHaveLength(0)
  })

  it('tries again when Claude is overloaded', async () => {
    answers = [failure(529, 'overloaded_error', 'Overloaded'), reply('{"matches":[]}')]
    expect(await ask(ENV, 1)).toEqual({ matches: [] })
    expect(sent).toHaveLength(2)
  })

  it('says so when the credit is used up, and does not ask again', async () => {
    answers = [failure(400, 'invalid_request_error', 'Your credit balance is too low')]
    await expect(ask()).rejects.toThrow(/credit balance is used up/)
    expect(sent).toHaveLength(1)
  })

  it('never puts the key in an error', async () => {
    answers = [failure(401, 'authentication_error', `invalid x-api-key ${KEY}`)]
    const error = await ask().catch((e: Error) => e)
    expect(String(error)).toMatch(/status 401/)
    expect(String(error)).not.toContain(KEY)
  })

  it('asks once more when the reply is not JSON', async () => {
    answers = [reply('I am not sure.'), reply('{"matches":[1]}')]
    expect(await ask()).toEqual({ matches: [1] })
  })

  it('throws when the reply is not JSON twice', async () => {
    answers = [reply('nope')]
    await expect(ask()).rejects.toThrow(/invalid JSON/i)
    expect(sent).toHaveLength(2)
  })

  it('counts the tokens under matching, not under the audit', async () => {
    answers = [reply('{"matches":[]}', { input_tokens: 1000, output_tokens: 200 }), reply('{"matches":[]}', { input_tokens: 500, output_tokens: 50 })]
    await ask()
    await ask()
    expect(getAiUsage()).toEqual([{ feature: 'matching', model: 'claude-haiku-5-5', calls: 2, inputTokens: 1500, outputTokens: 250 }])
  })
})
