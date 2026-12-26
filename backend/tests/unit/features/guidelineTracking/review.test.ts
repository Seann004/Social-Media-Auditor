import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryItem } from '../../../../src/features/guidelineTracking/itemMatch.js'
import { createReview, type Review } from '../../../../src/features/guidelineTracking/review.js'
import type { AskAi } from '../../../../src/features/guidelineTracking/ruleAi.js'
import { createTracker, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { createMemoryReview, type MemoryReview } from '../../../helpers/memoryReview.js'
import { createMemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const G = 'g-1'
const item = (over: Partial<LibraryItem> = {}): LibraryItem => ({
  itemId: 'i-1', itemDescription: 'Does the service remove reported content within 48 hours?', category: 'Reporting', severity: 'critical', reference: '1.1',
  itemName: null, helpText: null, answerOptions: null, verbatimClauseText: 'Services should remove reported content within 48 hours.', ...over,
})
const page = (...lines: string[]) => buildPdf([textPage(lines.flatMap((l) => [l, '']))])
const V1 = page('1.1 Services should remove reported content within 48 hours.', '1.2 Reports are easy to find on every screen of the app.')
const V2 = page('1.1 Services must remove reported content within 24 hours.', '1.2 Reports are easy to reach from every screen of the app.', '1.3 Services must publish a yearly report about safety.')

let memory: MemoryReview
let tracker: Tracker
let review: Review
let ask: ReturnType<typeof vi.fn<AskAi>>
let [v1, v2] = ['', '']

/** Judges everything as "same" and words every question as "AI question n?". */
const friendlyAi: AskAi = async (_system, user) => {
  const asked = JSON.parse(user) as { n: number; question?: unknown }[]
  return 'question' in asked[0]
    ? { items: asked.map(({ n }) => ({ n, question: `Is AI question ${n} answered?` })) }
    : { changes: asked.map(({ n }) => ({ n, direction: 'same', reason: 'Only clearer.' })) }
}

beforeEach(async () => {
  const tracking = createMemoryTracking({ [G]: 'Code' })
  memory = createMemoryReview([item()])
  tracker = createTracker({ repo: tracking.repo, files: tracking.files, web: { open: async () => { throw new Error() }, printPage: async () => { throw new Error() } } })
  v1 = (await tracker.upload(G, { bytes: V1, fileName: 'a.pdf', label: null }, null)).id
  v2 = (await tracker.upload(G, { bytes: V2, fileName: 'b.pdf', label: null }, null)).id
  ask = vi.fn(friendlyAi)
  review = createReview({ repo: memory.repo, compare: tracker.compare, ask })
})

describe('compare', () => {
  it('gives each change its meaning from the rules, and counts what is left to judge, without asking AI', async () => {
    const result = await review.compare(G, v1, v2)
    expect(result.changes.map((c) => c.meaning?.direction ?? null)).toEqual(['stricter', null, 'stricter'])
    expect(result.unjudged).toBe(1)
    expect(result.canAsk).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })
  it('asks AI only about the unclear ones, and only once', async () => {
    expect(await review.explain(G, v1, v2)).toMatchObject({ unjudged: 0, problem: null })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(JSON.parse(ask.mock.calls[0][1])).toHaveLength(1)
    expect((await review.compare(G, v1, v2)).changes[1].meaning).toEqual({ direction: 'same', reason: 'Only clearer.', by: 'ai' })
    await review.explain(G, v1, v2)
    expect(ask).toHaveBeenCalledTimes(1)
  })
  it('works without AI', async () => {
    review = createReview({ repo: memory.repo, compare: tracker.compare, ask: null })
    expect(await review.compare(G, v1, v2)).toMatchObject({ canAsk: false, unjudged: 1 })
    expect(await review.explain(G, v1, v2)).toMatchObject({ unjudged: 1, problem: expect.stringMatching(/not set up/i) })
  })
})

describe('a document with many changes', () => {
  /** Runs the review on made-up changes: only their texts matter here. */
  const reviewOf = (texts: readonly (readonly [string, string, string, string])[]) => {
    const changes = texts.map(([before, after, removed, added], i) => ({
      id: i + 1, type: 'modified', clause: '1', before: { page: 1, text: before, rects: [] }, after: { page: 1, text: after, rects: [] },
      parts: [{ op: 'removed', text: removed }, { op: 'added', text: added }],
    }))
    const compare = (async () => ({ before: {}, after: {}, changes, counts: {}, anchors: [] })) as never
    return createReview({ repo: memory.repo, compare, ask, now: () => now })
  }
  const NAMES = Array.from({ length: 200 }, (_, i) => `${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}x`)
  const renamed = (n: number) => NAMES.slice(0, n).map((x) => [`Avoid dark patterns in ${x}.`, `Avoid deceptive patterns in ${x}.`, 'dark', 'deceptive'] as const)
  const distinct = (n: number) => NAMES.slice(0, n).map((x) => [`Explain ${x} well.`, `Explain ${x}${x} well.`, x, `${x}${x}`] as const)
  const asked = () => ask.mock.calls.flatMap(([, user]) => JSON.parse(user) as unknown[]).length
  let now: Date
  beforeEach(() => { now = new Date('2026-12-17T08:00:00Z') })

  it('gives the same edit made in many places one key, and other edits their own', async () => {
    const { changes } = await reviewOf([...renamed(3), ...distinct(2)]).compare(G, v1, v2)
    const [a, b, c, d, e] = changes.map((change) => change.editKey)
    expect(a).not.toBeNull()
    expect([b, c]).toEqual([a, a])
    expect(d).not.toBeNull()
    expect(e).not.toBeNull()
    expect(new Set([a, d, e]).size).toBe(3)
  })
  it('gives no key to an edit whose place decides what it does', async () => {
    const limits = NAMES.slice(0, 3).map((x) => [`Except for ${x}, tell them.`, `Including ${x}, tell them.`, 'Except for', 'Including'] as const)
    const { changes } = await reviewOf(limits).compare(G, v1, v2)
    expect(changes.map((change) => change.editKey)).toEqual([null, null, null])
  })
  it('asks once about an edit that was made all over the document', async () => {
    const result = await reviewOf(renamed(80)).explain(G, v1, v2)
    expect(asked()).toBe(1)
    expect(result).toMatchObject({ unjudged: 0, problem: null })
    expect(result.changes[79].meaning).toEqual({ direction: 'same', reason: 'The same edit as elsewhere in the document. Only clearer.', by: 'ai' })
  })
  it('asks about each one when the edit does change the rule', async () => {
    ask.mockImplementation(async (_system, user) => ({ changes: (JSON.parse(user) as { n: number }[]).map(({ n }) => ({ n, direction: 'stricter', reason: 'More.' })) }))
    const result = await reviewOf(renamed(8)).explainAll(G, v1, v2)
    expect(asked()).toBe(8)
    expect(result.unjudged).toBe(0)
  })
  it('never spreads an answer about words that set a duty, a limit or an exception', async () => {
    const limits = NAMES.slice(0, 3).map((x) => [`Except for ${x}, tell them.`, `Including ${x}, tell them.`, 'Except for', 'Including'] as const)
    await reviewOf(limits).explain(G, v1, v2)
    expect(asked()).toBe(3)
  })
  it('asks about a part at a time, and says nothing is wrong when there is more', async () => {
    const result = await reviewOf(distinct(130)).explain(G, v1, v2)
    expect(result).toMatchObject({ unjudged: 70, problem: null })
  })
  it('goes on until everything is judged', async () => {
    expect(await reviewOf(distinct(130)).explainAll(G, v1, v2)).toMatchObject({ unjudged: 0, problem: null })
    expect(asked()).toBe(130)
  })
  it('stops when the AI stops answering, and keeps what it has', async () => {
    let calls = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
    ask.mockImplementation(async (...args) => { calls += 1; if (calls > 12) throw new Error('down'); return friendlyAi(...args) })
    const result = await reviewOf(distinct(130)).explainAll(G, v1, v2)
    expect(result.unjudged).toBe(130 - 72)
    expect(result.problem).toMatch(/could not be reached/)
    // One more try, in case it was a hiccup.
    expect(calls).toBe(14)
  })
  it('stops after a while, so that the notice is not held up', async () => {
    ask.mockImplementation(async (...args) => { now = new Date(now.getTime() + 60_000); return friendlyAi(...args) })
    expect((await reviewOf(distinct(180)).explainAll(G, v1, v2)).unjudged).toBe(60)
  })
})

describe('suggest', () => {
  it('suggests an edit for the affected item and a new item for the new requirement', async () => {
    const { suggestions, problem } = await review.suggest(G, v1, v2)
    expect(problem).toBeNull()
    expect(suggestions.map((s) => [s.kind, s.question, s.writtenBy])).toEqual([['edit', 'Is AI question 1 answered?', 'ai'], ['add', 'Is AI question 2 answered?', 'ai']])
    expect([...memory.suggestions.values()].every((s) => s.status === 'pending' && s.versionId === v2)).toBe(true)
    expect(memory.items.get('i-1')).toEqual(item())
  })
  it('keeps the rules\' wording when AI fails, and says so', async () => {
    ask.mockRejectedValue(new Error('down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { suggestions, problem } = await review.suggest(G, v1, v2)
    expect(suggestions[0]).toMatchObject({ question: 'Does the service remove reported content within 24 hours?', writtenBy: 'rules' })
    expect(problem).toMatch(/AI/)
  })
  it('leaves out a new item that the AI finds in the checklist in other words', async () => {
    memory.items.set('i-2', item({ itemId: 'i-2', itemDescription: 'Is a report about safety made public every year?', reference: '9', verbatimClauseText: null }))
    ask.mockImplementation(async (...args) => {
      const reply = await friendlyAi(...args) as { items?: { n: number }[] }
      const asked = JSON.parse(args[1]) as { similar?: { question: string }[] }[]
      return reply.items ? { items: reply.items.map((i, at) => ({ ...i, askedBy: (asked[at].similar?.findIndex((s) => /made public/.test(s.question)) ?? -1) + 1 || null })) } : reply
    })
    expect((await review.suggest(G, v1, v2)).suggestions.map((s) => s.kind)).toEqual(['edit'])
  })
  it('replaces the waiting ones when asked again, and does not bring back what was decided', async () => {
    const [edit] = (await review.suggest(G, v1, v2)).suggestions
    await review.reject(G, edit.id, 'admin-1')
    const again = await review.suggest(G, v1, v2)
    expect(again.suggestions.map((s) => s.kind)).toEqual(['add'])
    expect(memory.suggestions.size).toBe(2)
  })
})

describe('a decision made while the updates are worked out again', () => {
  it('is not offered a second time', async () => {
    const [, add] = (await review.suggest(G, v1, v2)).suggestions
    ask.mockImplementationOnce(async (...asked) => {
      await review.accept(G, add.id, {}, 'admin-1')
      return friendlyAi(...asked)
    })
    expect((await review.suggest(G, v1, v2)).suggestions.map((s) => s.kind)).toEqual(['edit'])
    expect([...memory.suggestions.values()].filter((s) => s.kind === 'add').map((s) => s.status)).toEqual(['accepted'])
  })
  it('cannot add an item that the checklist has by now', async () => {
    const [, add] = (await review.suggest(G, v1, v2)).suggestions
    memory.items.set('i-2', item({ itemId: 'i-2', verbatimClauseText: 'Services must publish a yearly report about safety.' }))
    await expect(review.accept(G, add.id, {}, 'a')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/already/i) })
    expect(memory.items.size).toBe(2)
  })
})

describe('deciding', () => {
  const first = async () => (await review.suggest(G, v1, v2)).suggestions
  it('changes the item to what the admin approved', async () => {
    const [edit] = await first()
    await review.accept(G, edit.id, { question: 'Is it gone in 24 hours?' }, 'admin-1')
    expect(memory.items.get('i-1')).toMatchObject({ itemDescription: 'Is it gone in 24 hours?', verbatimClauseText: 'Services must remove reported content within 24 hours.', severity: 'critical' })
    expect(memory.suggestions.get(edit.id)).toMatchObject({ status: 'accepted', decidedBy: 'admin-1', question: 'Is it gone in 24 hours?' })
    expect((await review.suggest(G, v1, v2)).suggestions.map((s) => s.kind)).toEqual(['add'])
  })
  it('adds a new item', async () => {
    const [, add] = await first()
    await review.accept(G, add.id, { category: 'Reports', severity: 'minor' }, 'admin-1')
    expect([...memory.items.values()][1]).toMatchObject({ itemDescription: 'Is AI question 2 answered?', category: 'Reports', severity: 'minor', reference: '1.3' })
    expect(memory.suggestions.get(add.id)?.itemId).toBe([...memory.items.keys()][1])
  })
  it('lists a new category in the library, which shows items by category, and drops one that is empty now', async () => {
    const [edit, add] = await first()
    await review.accept(G, add.id, { category: 'Transparency' }, 'admin-1')
    expect(memory.categories.list).toEqual(['Reporting', 'Transparency'])
    await review.accept(G, edit.id, { category: 'Transparency' }, 'admin-1')
    expect(memory.categories.list).toEqual(['Transparency'])
  })
  it('keeps the item when only the empty category could not be dropped', async () => {
    const [edit] = await first()
    const save = memory.repo.saveCategories
    memory.repo.saveCategories = vi.fn(save).mockImplementationOnce(save).mockRejectedValueOnce(new Error('database hiccup'))
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await review.accept(G, edit.id, { category: 'Transparency' }, 'admin-1')
    expect(memory.items.get('i-1')?.category).toBe('Transparency')
    expect(memory.suggestions.get(edit.id)?.status).toBe('accepted')
    expect(said).toHaveBeenCalled()
  })
  it('removes an item whose clause is gone', async () => {
    await review.suggest(G, v2, v1)
    memory.items.set('i-9', item({ itemId: 'i-9', reference: '1.3', verbatimClauseText: 'Services must publish a yearly report about safety.' }))
    const remove = (await review.suggest(G, v2, v1)).suggestions.find((s) => s.itemId === 'i-9')!
    expect(remove.kind).toBe('remove')
    await review.accept(G, remove.id, {}, 'admin-1')
    expect(memory.items.has('i-9')).toBe(false)
  })
  it('decides once, and only for its own guideline', async () => {
    const [edit] = await first()
    await expect(review.accept('other', edit.id, {}, 'a')).rejects.toMatchObject({ status: 404 })
    await review.reject(G, edit.id, 'a')
    await expect(review.accept(G, edit.id, {}, 'a')).rejects.toMatchObject({ status: 409 })
    expect(memory.items.get('i-1')).toEqual(item())
  })
  it('does not overwrite an item that was changed in the meantime', async () => {
    const [edit] = await first()
    memory.items.set('i-1', item({ itemDescription: 'Edited by hand?' }))
    await expect(review.accept(G, edit.id, {}, 'a')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/changed/i) })
    expect(memory.suggestions.get(edit.id)?.status).toBe('pending')
    memory.items.delete('i-1')
    await expect(review.accept(G, edit.id, {}, 'a')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/no longer/i) })
  })
  it('opens the decision again when the item could not be saved', async () => {
    const [edit] = await first()
    memory.repo.patchItem = async () => { throw new Error('database hiccup') }
    await expect(review.accept(G, edit.id, {}, 'a')).rejects.toThrow(/hiccup/)
    expect(memory.suggestions.get(edit.id)?.status).toBe('pending')
  })
})
