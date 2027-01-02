/**
 * One JSON call to Claude, the same shape as the Groq call, for when CLAUDE_API_KEY is set. Claude has no
 * "reply in JSON only" switch, so the JSON is read out of its text: a reply with none counts as unreadable,
 * which every caller already answers by asking once more. The key is never logged or put in an error.
 */
import Anthropic from '@anthropic-ai/sdk'
import type { BetaContentBlockParam, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { recordAiUsage } from '../../lib/aiUsage.js'
import type { AiJsonOptions, AiJsonResult, AiPart } from './aiTypes.js'
import { CACHE_HOUR_WRITE_RATE, CACHE_READ_RATE, CACHE_WRITE_RATE, CLAUDE_EFFORT, CLAUDE_MAX_RETRIES, CLAUDE_THINKING_ROOM_TOKENS, CLAUDE_TIMEOUT_MS, OUTPUT_RATE } from './config.js'

/** A declined request is re-run on the next model inside the same call, chosen by Anthropic from the kind of refusal. */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01'
/** Haiku has no fallback model: a declined request stays declined. */
const NO_FALLBACK_PREFIX = 'claude-haiku-'
const CREDIT_USED_UP = /credit balance/i

/** Claude cannot go on: the credit balance is used up, or its rate limit outlasted the retries. A run stops on it. */
export class ClaudeLimitError extends Error {
  readonly reason: 'credit' | 'rate'

  constructor(reason: 'credit' | 'rate') {
    super(reason === 'credit' ? 'Claude credit balance is used up' : 'Claude rate limit: the retries were used up')
    this.name = 'ClaudeLimitError'
    this.reason = reason
  }
}

export interface ClaudeCallDeps {
  /** For tests: a fake Messages endpoint. */
  baseURL?: string
  maxRetries?: number
}

const clients = new Map<string, Anthropic>()

export function clientFor(apiKey: string, deps: ClaudeCallDeps): Anthropic {
  const maxRetries = deps.maxRetries ?? CLAUDE_MAX_RETRIES
  const cacheKey = `${apiKey}|${deps.baseURL ?? ''}|${maxRetries}`
  const known = clients.get(cacheKey)
  if (known !== undefined) return known
  const client = new Anthropic({
    apiKey,
    maxRetries,
    timeout: CLAUDE_TIMEOUT_MS,
    ...(deps.baseURL === undefined ? {} : { baseURL: deps.baseURL }),
  })
  clients.set(cacheKey, client)
  return client
}

/** The JSON object in a reply: the whole text, or else the span from its first { to its last }. Null when there is none. */
export function parseJsonReply(text: string): unknown | null {
  const trimmed = text.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  for (const candidate of [trimmed, start >= 0 && end > start ? trimmed.slice(start, end + 1) : null]) {
    if (candidate === null || candidate === '') continue
    try {
      return JSON.parse(candidate) as unknown
    } catch {
      // Try the next candidate.
    }
  }
  return null
}

/** The error to report for a failed call, without the key or the request in it. */
export function claudeFailure(err: unknown): unknown {
  if (err instanceof Anthropic.RateLimitError) return new ClaudeLimitError('rate')
  if (err instanceof Anthropic.BadRequestError && CREDIT_USED_UP.test(err.message)) return new ClaudeLimitError('credit')
  if (err instanceof Anthropic.APIUserAbortError) return err
  if (err instanceof Anthropic.APIError && err.status !== undefined) return new Error(`Claude request failed with status ${err.status}`)
  return err
}

/** How long Claude keeps the text up to here for reuse. */
const keptFor = (cache: true | 'hour') => ({ type: 'ephemeral' as const, ...(cache === 'hour' ? { ttl: '1h' as const } : {}) })

const blockOf = (part: AiPart): BetaContentBlockParam =>
  part.type === 'image'
    ? { type: 'image', source: { type: 'base64', media_type: part.mediaType, data: part.data } }
    : { type: 'text', text: part.text, ...(part.cache === undefined ? {} : { cache_control: keptFor(part.cache) }) }

export async function callClaudeJson(opts: AiJsonOptions, deps: ClaudeCallDeps = {}): Promise<AiJsonResult> {
  // Text kept for an hour can't come after text kept for less.
  const isForAnHour = typeof opts.user !== 'string' && opts.user.some((p) => p.type === 'text' && p.cache === 'hour')
  const params: MessageCreateParamsNonStreaming = {
    model: opts.model,
    max_tokens: opts.maxTokens + CLAUDE_THINKING_ROOM_TOKENS,
    system: [{ type: 'text', text: opts.system, cache_control: keptFor(isForAnHour ? 'hour' : true) }],
    messages: [{ role: 'user', content: typeof opts.user === 'string' ? opts.user : opts.user.map(blockOf) }],
    output_config: { effort: CLAUDE_EFFORT },
    ...(opts.model.startsWith(NO_FALLBACK_PREFIX) ? {} : { betas: [FALLBACK_BETA], fallbacks: 'default' as const }),
  }
  let message: Anthropic.Beta.BetaMessage
  try {
    message = await clientFor(opts.apiKey, deps).beta.messages.create(params, opts.signal === undefined ? {} : { signal: opts.signal })
  } catch (err) {
    throw claudeFailure(err)
  }
  const usage = message.usage
  const reused = usage.cache_read_input_tokens ?? 0
  const stored = usage.cache_creation_input_tokens ?? 0
  const storedForAnHour = Math.min(stored, usage.cache_creation?.ephemeral_1h_input_tokens ?? 0)
  const input = usage.input_tokens + reused + stored
  const tokens = input + usage.output_tokens
  const costTokens = Math.round(usage.input_tokens + usage.output_tokens * OUTPUT_RATE + reused * CACHE_READ_RATE + (stored - storedForAnHour) * CACHE_WRITE_RATE + storedForAnHour * CACHE_HOUR_WRITE_RATE)
  recordAiUsage(opts.feature ?? 'evidence', opts.model, { prompt_tokens: input, completion_tokens: usage.output_tokens, total_tokens: tokens })
  if (message.stop_reason === 'refusal') return { content: null, tokens, costTokens }
  const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
  return { content: parseJsonReply(text), tokens, costTokens }
}
