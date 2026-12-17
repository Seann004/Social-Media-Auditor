import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GroqLimitError } from '../../../../src/lib/groq.js'
import { judgeWithAi, wordQuestionsWithAi, type AskAi } from '../../../../src/features/guidelineTracking/ruleAi.js'

const texts = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, before: `Old ${i}`, after: `New ${i}` }))
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => vi.restoreAllMocks())

describe('judgeWithAi', () => {
  it('asks in small groups and files each answer under its change', async () => {
    const ask = vi.fn<AskAi>(async (_system, user) => ({ changes: (JSON.parse(user) as { n: number }[]).map(({ n }) => ({ n, direction: 'stricter', reason: `Because ${n}.` })) }))
    const { found, problem } = await judgeWithAi(texts(13), ask)
    expect(ask).toHaveBeenCalledTimes(3)
    expect(problem).toBeNull()
    expect(found.size).toBe(13)
    expect(found.get('k7')).toEqual({ direction: 'stricter', reason: 'Because 2.', by: 'ai' })
  })
  it('writes every reason as a sentence', async () => {
    const reasons = ['changed "find" to "reach" ', 'Is it stricter?', 'eSafety is named now']
    const { found } = await judgeWithAi(texts(3), async () => ({ changes: reasons.map((reason, i) => ({ n: i + 1, direction: 'same', reason })) }))
    expect([...found.values()].map(({ reason }) => reason)).toEqual(['Changed "find" to "reach".', 'Is it stricter?', 'eSafety is named now.'])
  })
  it('keeps only answers it understands', async () => {
    const { found } = await judgeWithAi(texts(3), async () => ({ changes: [{ n: 1, direction: 'harsher', reason: 'x' }, { n: 2, direction: 'looser', reason: '' }, { n: 99, direction: 'same', reason: 'x' }, { n: 3, direction: 'looser', reason: 'Fewer services are covered.' }] }))
    expect([...found.keys()]).toEqual(['k2'])
  })
  it('keeps what it has and says why it stopped', async () => {
    let calls = 0
    const ask: AskAi = async () => { calls += 1; if (calls > 1) throw new GroqLimitError(1200); return { changes: [{ n: 1, direction: 'same', reason: 'Only clearer.' }] } }
    const { found, problem } = await judgeWithAi(texts(20), ask)
    expect(calls).toBe(2)
    expect(found.size).toBe(1)
    expect(problem).toMatch(/limit/i)
    expect((await judgeWithAi(texts(1), async () => { throw new Error('secret detail') })).problem).not.toMatch(/secret/)
  })
  it('says so when an answer cannot be used, and still asks about the rest', async () => {
    let calls = 0
    const ask: AskAi = async () => { calls += 1; return calls === 1 ? null : { changes: [{ n: 1, direction: 'same', reason: 'Only clearer.' }] } }
    const { found, problem } = await judgeWithAi(texts(8), ask)
    expect([...found.keys()]).toEqual(['k6'])
    expect(problem).toMatch(/no usable answer/i)
  })
  it('shows the AI the part of a long text that changed', async () => {
    const long = 'Services keep a record of every report they get. '.repeat(40)
    const ask = vi.fn<AskAi>(async () => ({ changes: [{ n: 1, direction: 'stricter', reason: 'Sooner.' }] }))
    await judgeWithAi([{ key: 'k', before: `${long}Answer in 48 hours. ${long}`, after: `${long}Answer in 24 hours. ${long}` }], ask)
    const [{ before, after }] = JSON.parse(ask.mock.calls[0][1]) as { before: string; after: string }[]
    expect(before).toContain('Answer in 48 hours.')
    expect(after).toContain('Answer in 24 hours.')
    expect(before.length).toBeLessThan(1300)
  })
})

describe('wordQuestionsWithAi', () => {
  it('returns a question per item and drops unusable ones', async () => {
    const ask: AskAi = async () => ({ items: [{ n: 1, question: 'Does the service verify age?' }, { n: 2, question: '' }, { n: 3, question: 'x'.repeat(900) }] })
    const { found } = await wordQuestionsWithAi([1, 2, 3].map((n) => ({ key: `s${n}`, question: 'Old?', before: 'a', after: 'b' })), ask)
    expect([...found]).toEqual([['s1', { question: 'Does the service verify age?', isNeedless: false }]])
  })
  it('leaves out a new item that asks nothing, or that an item it was shown asks already', async () => {
    const ask = vi.fn<AskAi>(async () => ({ items: [1, 2, 3, 4, 5].map((n) => ({ n, question: 'Does the service do it?', asksNothing: n === 1, askedBy: [null, 1, 9, null, 1][n - 1] })) }))
    const entry = (key: string, question: string | null, similar: string[]) => ({ key, question, before: null, after: 'Do it.', similar })
    const { found } = await wordQuestionsWithAi([entry('nothing', null, []), entry('asked', null, ['Is it done?']), entry('made up', null, ['Is it done?']), entry('new', null, []), entry('edit', 'Is it done?', [])], ask)
    expect([...found].filter(([, { isNeedless }]) => isNeedless).map(([key]) => key)).toEqual(['nothing', 'asked'])
    expect(JSON.parse(ask.mock.calls[0][1])[1]).toMatchObject({ similar: [{ n: 1, question: 'Is it done?' }] })
  })
  it('understands a needless item without a question, and a question that only copies one of the checklist', async () => {
    const ask: AskAi = async () => ({ items: [{ n: 1, question: '', asksNothing: true }, { n: 2, question: null, askedBy: 1 }, { n: 3, question: 'Is it done  quickly by the service' }, { n: 4, question: '' }] })
    const entry = (key: string) => ({ key, question: null, before: null, after: 'Do it.', similar: ['Is it done quickly by the service?'] })
    const { found, problem } = await wordQuestionsWithAi(['nothing', 'asked', 'copied', 'empty'].map(entry), ask)
    expect([...found].map(([key, { isNeedless }]) => [key, isNeedless])).toEqual([['nothing', true], ['asked', true], ['copied', true]])
    expect(problem).toBeNull()
  })
  it('does not lose an edit of an item that the AI answers without a question', async () => {
    const ask: AskAi = async () => ({ items: [{ n: 1, question: '', asksNothing: true }] })
    expect((await wordQuestionsWithAi([{ key: 'edit', question: 'Is it done?', before: 'a', after: 'b' }], ask)).found.size).toBe(0)
  })
  const worded = async (reply: string, after: string, question: string | null = null) =>
    (await wordQuestionsWithAi([{ key: 'k', question, before: null, after }], async () => ({ items: [{ n: 1, question: reply }] }))).found.get('k')?.question
  it.each([
    ['Does the service contain any content that may induce a child to self-harm?', 'Does the service keep out any content that may induce a child to self-harm?'],
    ['Does the service contain content that promotes the use of dangerous drugs?', 'Does the service keep out content that promotes the use of dangerous drugs?'],
    ['Does the provider host harmful content on financial fraud?', 'Does the provider keep out harmful content on financial fraud?'],
  ])('turns a question around when "yes" would break the rule: %s', async (reply, expected) => {
    expect(await worded(reply, 'Content that may harm a child;')).toBe(expected)
  })
  it('leaves a question alone that asks for what the rule wants', async () => {
    const wanted = 'Does the service contain content that explains the rules to children?'
    expect(await worded(wanted, 'Services must contain content that explains the rules to children.')).toBe(wanted)
    expect(await worded(wanted, 'Content that explains;', wanted)).toBe(wanted)
    expect(await worded('Does the service avoid content on fraud?', 'Content on fraud;')).toBe('Does the service avoid content on fraud?')
  })
})
