import { callAiJson } from '../evidence/aiCall.js'
import type { AskAi } from './ruleAi.js'

const DEFAULT_MODEL = 'openai/gpt-oss-120b'

/** The Groq account the app already uses, with a model of its own: GROQ_MODEL may be a small one. Null without a key, or with GUIDELINE_AI=off: then only the fixed rules work. */
export function createAskGroq(env: Record<string, string | undefined>): AskAi | null {
  const apiKey = env.GROQ_API_KEY
  if (!apiKey || env.GUIDELINE_AI === 'off') return null
  const model = env.GUIDELINE_GROQ_MODEL?.trim() || DEFAULT_MODEL
  return async (system, user, maxTokens) => (await callAiJson({ apiKey, model, system, user, maxTokens, feature: 'guidelines' })).content
}
