import { parseJsonReply, type ClaudeCallDeps } from '../evidence/claudeCall.js'
import { WholeDocumentError } from '../generator/failure.js'
import { inOrder } from '../generator/inOrder.js'
import { sendStep } from '../generator/send.js'
import { JUDGE_EFFORT, JUDGE_MAX_TOKENS, JUDGE_TIMEOUT_MS, PARTS_AT_ONCE } from './config.js'
import type { Tokens } from './types.js'

export interface ClaudeInput {
  apiKey: string
  model: string
  signal?: AbortSignal
}

const chunks = <T>(list: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

/**
 * Asks about a list in parts, and once more about what was left out of the answers.
 * An answer counts when `read` accepts it; a failed request or an unreadable reply fails it all.
 */
export async function askInParts<T, R>(
  input: ClaudeInput,
  ask: { things: readonly T[]; perPart: number; idOf: (thing: T) => string; system: string; user: (part: readonly T[]) => string; list: string; read: (raw: unknown) => R | null },
  deps: ClaudeCallDeps,
): Promise<{ answers: Map<string, R> } & Tokens> {
  const once = async (things: readonly T[]) => inOrder(chunks(things, ask.perPart), PARTS_AT_ONCE, async (part) => {
    const reply = await sendStep(
      {
        apiKey: input.apiKey, model: input.model, system: ask.system, user: ask.user(part),
        maxTokens: JUDGE_MAX_TOKENS, effort: JUDGE_EFFORT, timeoutMs: JUDGE_TIMEOUT_MS,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      },
      deps,
    )
    const entries = (parseJsonReply(reply.text) as Record<string, unknown> | null)?.[ask.list]
    if (!Array.isArray(entries)) throw new WholeDocumentError('unreadable')
    const known = new Set(part.map(ask.idOf))
    const answers = entries.flatMap((raw: unknown): [string, R][] => {
      const id = (raw as { id?: unknown } | null)?.id
      const answer = typeof id === 'string' && known.has(id) ? ask.read(raw) : null
      return answer === null ? [] : [[id as string, answer]]
    })
    return { answers, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens }
  })

  const first = await once(ask.things)
  const answered = new Set(first.flatMap((part) => part.answers.map(([id]) => id)))
  const missing = ask.things.filter((thing) => !answered.has(ask.idOf(thing)))
  const replies = [...first, ...await once(missing)]
  return {
    answers: new Map(replies.flatMap((part) => part.answers)),
    inputTokens: replies.reduce((sum, r) => sum + r.inputTokens, 0),
    outputTokens: replies.reduce((sum, r) => sum + r.outputTokens, 0),
  }
}
