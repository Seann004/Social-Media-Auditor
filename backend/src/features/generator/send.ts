/**
 * One streamed Claude request of a Full document run: sends it with the fallback setting, logs the usage under
 * "extraction", and turns a failure, a refusal or a cut-short reply into a WholeDocumentError.
 */
import type Anthropic from '@anthropic-ai/sdk'
import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { recordAiUsage } from '../../lib/aiUsage.js'
import { clientFor, FALLBACK_BETA, type ClaudeCallDeps } from '../evidence/claudeCall.js'
import { toFailure, WholeDocumentError } from './failure.js'

export interface StepRequest {
  apiKey: string
  model: string
  system: string
  user: string
  maxTokens: number
  effort: 'low' | 'medium' | 'high'
  timeoutMs: number
  signal?: AbortSignal
}

export interface StepReply {
  text: string
  inputTokens: number
  outputTokens: number
  /** The model that actually answered: another one when a fallback stepped in. */
  answeredBy: string
}

export async function sendStep(input: StepRequest, deps: ClaudeCallDeps): Promise<StepReply> {
  const params: BetaMessageStreamParams = {
    model: input.model,
    max_tokens: input.maxTokens,
    system: [{ type: 'text', text: input.system, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: input.user }],
    output_config: { effort: input.effort },
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
  }
  const options = { timeout: input.timeoutMs, ...(input.signal === undefined ? {} : { signal: input.signal }) }
  let message: Anthropic.Beta.BetaMessage
  try {
    message = await clientFor(input.apiKey, deps).beta.messages.stream(params, options).finalMessage()
  } catch (err) {
    throw toFailure(err)
  }
  const usage = message.usage
  const inputTokens = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
  const outputTokens = usage.output_tokens
  const answeredBy = message.model || input.model
  recordAiUsage('extraction', answeredBy, { prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: inputTokens + outputTokens })
  if (message.stop_reason === 'refusal') throw new WholeDocumentError('declined')
  if (message.stop_reason === 'max_tokens') throw new WholeDocumentError('cut_short')
  const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
  return { text, inputTokens, outputTokens, answeredBy }
}
