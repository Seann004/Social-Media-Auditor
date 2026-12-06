import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../src/features/evidence/claudeCall.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/features/evidence/claudeCall.js')>()),
  callClaudeJson: vi.fn(async () => ({ content: { from: 'claude' }, tokens: 1 })),
}))
vi.mock('../../../../src/lib/groq.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/lib/groq.js')>()),
  groqFetchWithRetry: vi.fn(
    async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"from":"groq"}' } }], usage: { total_tokens: 2 } }), { status: 200 }),
  ),
}))

const { callAiJson } = await import('../../../../src/features/evidence/aiCall.js')
const { callClaudeJson, ClaudeLimitError } = await import('../../../../src/features/evidence/claudeCall.js')
const { groqFetchWithRetry } = await import('../../../../src/lib/groq.js')
const { pickAi, DEFAULT_EVIDENCE_MODEL } = await import('../../../../src/features/evidence/index.js')
const { isGroqLimit } = await import('../../../../src/features/evidence/runnerShared.js')

describe('pickAi: which AI the audit uses', () => {
  it('uses Claude Sonnet 5.5 when only the Claude key is set', () => {
    expect(pickAi({ CLAUDE_API_KEY: 'c' })).toEqual({ provider: 'claude', apiKey: 'c', model: 'claude-sonnet-5-5' })
  })

  it('uses the Claude model setting when given', () => {
    expect(pickAi({ CLAUDE_API_KEY: 'c', EVIDENCE_CLAUDE_MODEL: 'claude-opus-5-5' }).model).toBe('claude-opus-5-5')
  })

  it("uses Groq with today's model when only the Groq key is set", () => {
    expect(pickAi({ GROQ_API_KEY: 'g' })).toEqual({ provider: 'groq', apiKey: 'g', model: DEFAULT_EVIDENCE_MODEL })
  })

  it('uses the Groq model setting when given', () => {
    expect(pickAi({ GROQ_API_KEY: 'g', EVIDENCE_GROQ_MODEL: 'llama-x' }).model).toBe('llama-x')
  })

  it('prefers Claude when both keys are set', () => {
    expect(pickAi({ CLAUDE_API_KEY: 'c', GROQ_API_KEY: 'g' }).provider).toBe('claude')
  })

  it('is not configured when neither key is set', () => {
    expect(pickAi({})).toEqual({ provider: null, apiKey: '', model: DEFAULT_EVIDENCE_MODEL })
  })
})

describe('callAiJson: where each call goes', () => {
  const base = { apiKey: 'k', system: 's', user: 'u', maxTokens: 10 }

  it('sends a Claude model to Claude only', async () => {
    vi.mocked(callClaudeJson).mockClear()
    vi.mocked(groqFetchWithRetry).mockClear()
    expect((await callAiJson({ ...base, model: 'claude-sonnet-5-5' })).content).toEqual({ from: 'claude' })
    expect(callClaudeJson).toHaveBeenCalledTimes(1)
    expect(groqFetchWithRetry).not.toHaveBeenCalled()
  })

  it('sends a Groq model to Groq only', async () => {
    vi.mocked(callClaudeJson).mockClear()
    vi.mocked(groqFetchWithRetry).mockClear()
    expect((await callAiJson({ ...base, model: 'openai/gpt-oss-120b' })).content).toEqual({ from: 'groq' })
    expect(groqFetchWithRetry).toHaveBeenCalledTimes(1)
    expect(callClaudeJson).not.toHaveBeenCalled()
  })
})

describe('isGroqLimit: a run stops cleanly on a Claude limit', () => {
  it('treats a used-up credit balance as a limit', () => {
    expect(isGroqLimit(new ClaudeLimitError('credit'))).toBe(true)
  })

  it('treats a Claude rate limit as a limit', () => {
    expect(isGroqLimit(new ClaudeLimitError('rate'))).toBe(true)
  })

  it('does not treat an ordinary error as a limit', () => {
    expect(isGroqLimit(new Error('boom'))).toBe(false)
  })
})
