import { callClaudeJson, type ClaudeCallDeps } from '../features/evidence/claudeCall.js'
import { resolveMappingModel } from './mappingService.js'

/** Reply cap for one matching call: 8 items with a few matches each, with room to spare. Claude's thinking gets its own room on top. */
export const MAPPING_MAX_OUTPUT_TOKENS = 1_500

/**
 * Sends one matching prompt to Claude and returns its parsed JSON reply. The Claude library itself waits and tries
 * again after a network failure, a rate limit or an overloaded server. A reply that is not JSON is asked for once more.
 * Throws when the key is missing, Claude answers with an error, or the reply is unreadable twice.
 */
export async function askMappingModel(
  systemPrompt: string,
  userPrompt: string,
  env: Record<string, string | undefined> = process.env,
  deps: ClaudeCallDeps = {},
): Promise<unknown> {
  const apiKey = env.CLAUDE_API_KEY?.trim()
  if (!apiKey) throw new Error('CLAUDE_API_KEY is not configured on the backend server')
  const model = resolveMappingModel(env)

  for (let attempt = 0; attempt < 2; attempt++) {
    const { content } = await callClaudeJson(
      { apiKey, model, system: systemPrompt, user: userPrompt, maxTokens: MAPPING_MAX_OUTPUT_TOKENS, feature: 'matching' },
      deps,
    )
    if (content !== null) return content
  }
  throw new Error('Claude returned invalid JSON twice')
}
