import { groqFetchWithRetry } from '../../lib/groq.js'
import { recordAiUsage } from '../../lib/aiUsage.js'
import { AI_REASONING_EFFORT, AI_TEMPERATURE, GROQ_MAX_WAIT_MS, GROQ_NETWORK_RETRY_DELAYS_MS } from './config.js'
import { retryOnNetworkFailure } from './networkRetry.js'
import type { AiJsonOptions, AiJsonResult, AiPart } from './aiTypes.js'
import { callClaudeJson } from './claudeCall.js'

export type { AiJsonOptions, AiJsonResult, AiPart } from './aiTypes.js'

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
const REASONING_MODEL_PREFIX = 'openai/gpt-oss'

const CLAUDE_MODEL_PREFIX = 'claude-'

interface GroqBody {
  choices?: { message?: { content?: string } }[]
  usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number }
}

/** One JSON call of the audit AI: to Claude for a Claude model, to Groq for any other. */
export function callAiJson(opts: AiJsonOptions): Promise<AiJsonResult> {
  return opts.model.startsWith(CLAUDE_MODEL_PREFIX) ? callClaudeJson(opts) : callGroqJson(opts)
}

/**
 * One JSON-mode Groq call. A daily limit surfaces as GroqLimitError; other failures throw with the status only.
 * A failure of the network itself (no HTTP status) is tried again after short waits; an HTTP error never is,
 * apart from the 429 waits inside groqFetchWithRetry.
 */
async function callGroqJson(opts: AiJsonOptions): Promise<AiJsonResult> {
  const user = plainText(opts.user)
  const body = await retryOnNetworkFailure(() => requestOnce({ ...opts, user }), {
    label: `Groq call (model ${opts.model})`,
    delaysMs: GROQ_NETWORK_RETRY_DELAYS_MS,
    ...(opts.signal === undefined ? {} : { signal: opts.signal }),
  })
  const tokens = body.usage?.total_tokens ?? 0
  recordAiUsage(opts.feature ?? 'evidence', opts.model, body.usage)
  const text = body.choices?.[0]?.message?.content
  if (typeof text !== 'string') return { content: null, tokens }
  try {
    return { content: JSON.parse(text) as unknown, tokens }
  } catch {
    return { content: null, tokens }
  }
}

/** The pieces as one text. */
function plainText(user: string | readonly AiPart[]): string {
  if (typeof user === 'string') return user
  return user
    .map((part) => {
      if (part.type === 'image') throw new Error('This AI cannot read pictures')
      return part.text
    })
    .join('\n\n')
}

/** One request and its body. Reading the body is inside, so a connection that breaks mid-reply is retried too. */
async function requestOnce(opts: AiJsonOptions): Promise<GroqBody> {
  const res = await groqFetchWithRetry(
    GROQ_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify({
        model: opts.model,
        messages: [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.user },
        ],
        temperature: AI_TEMPERATURE,
        max_tokens: opts.maxTokens,
        response_format: { type: 'json_object' },
        ...(opts.model.startsWith(REASONING_MODEL_PREFIX) ? { reasoning_effort: AI_REASONING_EFFORT } : {}),
      }),
      ...(opts.signal === undefined ? {} : { signal: opts.signal }),
    },
    3,
    GROQ_MAX_WAIT_MS / 1000,
  )
  if (res.status === BAD_REQUEST) return badRequest(res, opts.model)
  if (!res.ok) throw new Error(`Groq request failed with status ${res.status}`)
  return (await res.json()) as GroqBody
}

const BAD_REQUEST = 400
/** Groq's 400 code when JSON mode is on and the model's output is not valid JSON. */
const JSON_VALIDATE_FAILED = 'json_validate_failed'

/**
 * A 400 whose code is json_validate_failed is the model writing bad JSON, the same as an unreadable
 * reply: it comes back with no choices (content null, tokens from usage or 0), so the callers' try-once-more
 * applies. Any other 400 throws as before, with the status only. Only the error code is logged.
 */
async function badRequest(res: Response, model: string): Promise<GroqBody> {
  type ErrorBody = { error?: { code?: unknown }; usage?: GroqBody['usage'] }
  const body = (await res.json().catch(() => null)) as ErrorBody | null
  const code = typeof body?.error?.code === 'string' ? body.error.code : 'none'
  if (code === JSON_VALIDATE_FAILED) {
    console.error(`[evidence] Groq call (model ${model}): 400 ${code}; treated as an unreadable reply`)
    return { usage: { total_tokens: body?.usage?.total_tokens ?? 0 } }
  }
  console.error(`[evidence] Groq call (model ${model}): 400 with error code ${code}`)
  throw new Error(`Groq request failed with status ${res.status}`)
}
