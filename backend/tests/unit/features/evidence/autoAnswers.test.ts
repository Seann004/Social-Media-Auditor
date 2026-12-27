import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fillProvenAnswers, mayFill, type FillDeps } from '../../../../src/features/evidence/autoAnswers.js'
import type { AnswerRow } from '../../../../src/features/evidence/auditData.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { NewSuggestion } from '../../../../src/features/evidence/repository.js'
import type { AnswerStatus, Decision, Suggestion } from '../../../../src/features/evidence/types.js'
import { createAnswerBook, type AnswerBook } from '../../../fixtures/answerBook.js'

const HEAD = 'u-head'
const AUDITOR = 'u-aud'

const suggestion = (over: Partial<Suggestion> = {}): Suggestion => ({
  id: 's1', runId: 'run1', projectId: 'p1', itemId: 'i1', suggestedResult: 'yes', reason: 'It says so.', confidence: 'high', flags: [], passageIdsSent: [], originSuggestionId: null, source: 'app', quotes: [], ...over,
})
const decision = (over: Partial<Decision> = {}): Decision => ({
  id: 'd1', suggestionId: 's1', projectId: 'p1', itemId: 'i1', userId: null, decision: 'accepted', finalResult: 'compliant', overrideReason: null, origin: 'auto_fill', decidedAt: '2026-12-26T10:00:00.000Z', ...over,
})
const row = (over: Partial<AnswerRow> = {}): AnswerRow => ({ itemId: 'i1', userId: HEAD, guidelineId: 'g1', result: 'compliant', notes: null, findings: 'It says so.', filledByAi: true, ...over })
const persons = (over: Partial<AnswerRow> = {}): AnswerRow => row({ userId: AUDITOR, findings: null, filledByAi: false, ...over })

const FILL = { kind: 'fill', decisionToo: true, replacing: null }
const EARLIER = decision({ suggestionId: 's0' })

describe('mayFill', () => {
  it.each([
    ['a proven answer on an untouched item', suggestion(), true, [], [], FILL],
    ['a proven "no"', suggestion({ suggestedResult: 'no' }), true, [], [], FILL],
    ['the same, held already', suggestion(), true, [row()], [decision()], null],
    ['a crash between the decision and the answer', suggestion(), true, [], [decision()], { ...FILL, decisionToo: false }],
    ['the AI’s earlier answer, the same with another reason', suggestion(), true, [row({ findings: 'Old.' })], [EARLIER], { ...FILL, replacing: { findings: 'Old.' } }],
    ['the AI’s earlier answer, another one', suggestion({ suggestedResult: 'no' }), true, [row({ findings: null })], [EARLIER], { ...FILL, replacing: { findings: null } }],
    ['a crash before it replaced the earlier one', suggestion({ suggestedResult: 'no' }), true, [row({ findings: 'Old.' })], [EARLIER, decision({ id: 'd2' })], { ...FILL, decisionToo: false, replacing: { findings: 'Old.' } }],
    ['an earlier one that was taken back', suggestion(), true, [], [EARLIER], FILL],
  ])('%s', (_name, given, proven, rows, decisions, plan) => {
    expect(mayFill(given, proven, rows, decisions)).toEqual(plan)
  })

  it.each([
    ['an answer', [persons()], []],
    ['a note only', [persons({ result: 'not_started', notes: 'Look again' })], []],
    ['a finding only', [persons({ result: 'not_started', findings: 'Seen' })], []],
    ['a flag only', [persons({ result: 'needs_review' })], []],
    ['a head auditor’s answer by hand', [row({ filledByAi: false })], []],
    ['a decision only', [], [decision({ userId: AUDITOR, origin: 'card' })]],
    ['a decision on the button only', [], [decision({ userId: AUDITOR, origin: 'answer_button', decision: 'overridden' })]],
    ['an answer that matched by itself', [], [decision({ origin: 'auto_match' })]],
    ['a decision before the AI’s own', [row()], [decision({ userId: AUDITOR, origin: 'card' }), EARLIER]],
  ])('never when the item has %s of a person', (_name, rows, decisions) => {
    expect(mayFill(suggestion(), true, rows, decisions)).toBeNull()
    expect(mayFill(suggestion({ suggestedResult: 'no' }), false, rows, decisions)).toBeNull()
  })

  it.each([
    ['nothing there', suggestion(), [], [], null],
    ['the AI’s earlier answer, another one', suggestion({ suggestedResult: 'no' }), [row({ findings: 'Old.' })], [EARLIER], { kind: 'withdraw', findings: 'Old.' }],
    ['the AI’s earlier answer, the same', suggestion(), [row({ findings: 'Old.' })], [EARLIER], null],
    ['the AI’s earlier answer, and none now', suggestion({ suggestedResult: null }), [row()], [EARLIER], null],
  ])('an answer that isn’t proven: %s', (_name, given, rows, decisions, plan) => {
    expect(mayFill(given, false, rows, decisions)).toEqual(plan)
  })

  it('an answer with a review mark counts as not proven', () => {
    const marked = suggestion({ flags: [{ type: 'default_unverified', reason: 'Seen on one account.' }] })
    expect(mayFill(marked, true, [], [])).toBeNull()
    expect(mayFill({ ...marked, suggestedResult: 'no' }, true, [row()], [EARLIER])).toEqual({ kind: 'withdraw', findings: 'It says so.' })
  })
})

describe('fillProvenAnswers', () => {
  let repo: ReturnType<typeof createMemoryRepository>
  let book: AnswerBook
  let status: string | null
  let holder: string | null
  let deps: FillDeps
  const logged = vi.spyOn(console, 'error')

  beforeEach(() => {
    logged.mockReset()
    logged.mockImplementation(() => undefined)
    repo = createMemoryRepository()
    book = createAnswerBook(repo, HEAD)
    status = 'not_submitted'
    holder = HEAD
    deps = {
      repo,
      screenshots: repo,
      audit: {
        listAnswers: (id) => book.listAnswers(id),
        fillAnswer: (input) => book.fillAnswer(input),
        withdrawFill: (input) => book.withdrawFill(input),
        listChecklistItems: async () => ['i1', 'i2', 'i3'].map((id) => ({ id, guidelineId: `g-${id}`, category: 'Privacy', name: id, text: id, helpText: null })),
        getProjectInfo: async (projectId) => ({ projectId, title: 't', platform: 'x', headAuditorId: holder }),
        getSubmissionStatus: async () => status as never,
      },
    }
  })

  const stored = async (over: Partial<NewSuggestion> = {}): Promise<Suggestion> => {
    await repo.upload('p1/run1/hl.jpg', Buffer.from('x'))
    return repo.addSuggestion({
      runId: 'run1', projectId: 'p1', itemId: 'i1', suggestedResult: 'yes', reason: 'It says so.', confidence: 'high', flags: [], passageIdsSent: [], source: 'app',
      quotes: [{ passageId: 'x', pageId: null, quoteText: 'q', verified: true, highlightScreenshotPath: 'p1/run1/hl.jpg' }], ...over,
    })
  }
  const fill = (suggestions: Suggestion[], proven = suggestions.map((s) => s.itemId)) => fillProvenAnswers(deps, { projectId: 'p1', suggestions, proven: new Set(proven) })
  const decisions = async () => (await repo.listDecisions('p1')).map((d) => [d.itemId, d.origin, d.userId, d.decision, d.finalResult, d.suggestionId])
  const answers = () => book.rows.map((r) => [r.itemId, r.userId, r.result, r.findings])

  it('writes one decision, and one answer under the head auditor with its reason and picture', async () => {
    const s = await stored()
    expect(await fill([s])).toEqual(['i1'])
    expect(await decisions()).toEqual([['i1', 'auto_fill', null, 'accepted', 'compliant', s.id]])
    expect(book.rows).toEqual([expect.objectContaining({ itemId: 'i1', userId: HEAD, guidelineId: 'g-i1', result: 'compliant', findings: 'It says so.', images: [{ url: expect.any(String), name: 'AI evidence hl.jpg' }] })])
  })

  it('writes nothing twice, and still says that the answer stands', async () => {
    const s = await stored()
    await fill([s])
    const before = structuredClone(book.rows)
    expect(await fill([s])).toEqual(['i1'])
    expect(await decisions()).toHaveLength(1)
    expect(book.rows).toEqual(before)
  })

  it('leaves what isn’t proven as a suggestion', async () => {
    expect(await fill([await stored(), await stored({ itemId: 'i2' })], ['i2'])).toEqual(['i2'])
    expect(answers()).toEqual([['i2', HEAD, 'compliant', 'It says so.']])
  })

  it('writes the decision first, and finishes once what a crash left between the two', async () => {
    const s = await stored()
    const real = deps.audit.fillAnswer
    deps.audit.fillAnswer = async () => { throw new Error('the server is gone') }
    expect(await fill([s])).toEqual([])
    expect(await decisions()).toHaveLength(1)
    expect(answers()).toEqual([])
    deps.audit.fillAnswer = real
    expect(await fill([s])).toEqual(['i1'])
    expect(await decisions()).toHaveLength(1)
    expect(answers()).toHaveLength(1)
  })

  it('replaces the AI’s own earlier answer with a proven one', async () => {
    await fill([await stored()])
    expect(await fill([await stored({ runId: 'run2', suggestedResult: 'no', reason: 'It is off now.' })])).toEqual(['i1'])
    expect(answers()).toEqual([['i1', HEAD, 'non_compliant', 'It is off now.']])
    expect(await decisions()).toHaveLength(2)
  })

  it('takes its earlier answer back when a different one isn’t proven, and keeps it for the same one or none', async () => {
    await fill([await stored(), await stored({ itemId: 'i2' }), await stored({ itemId: 'i3' })])
    const later = [await stored({ runId: 'run2', suggestedResult: 'no' }), await stored({ runId: 'run2', itemId: 'i2', reason: 'Again.' }), await stored({ runId: 'run2', itemId: 'i3', suggestedResult: null, quotes: [] })]
    expect(await fill(later, [])).toEqual([])
    expect(answers()).toEqual([['i2', HEAD, 'compliant', 'It says so.'], ['i3', HEAD, 'compliant', 'It says so.']])
  })

  it.each([
    ['the same answer', 'compliant', ['auto_fill', 'auto_match']],
    ['another answer', 'non_compliant', ['auto_fill']],
  ])('a person gives %s at that moment: theirs stays, and isn’t the AI’s', async (_name, result, origins) => {
    const real = deps.audit.fillAnswer
    deps.audit.fillAnswer = async (input) => {
      book.personAnswers('i1', result as AnswerStatus)
      return real(input)
    }
    expect(await fill([await stored()])).toEqual([])
    expect(answers()).toEqual([['i1', AUDITOR, result, null]])
    expect((await decisions()).map(([, origin]) => origin)).toEqual(origins)
  })

  it('says nothing about a person when nobody answered and it could not be written', async () => {
    deps.audit.fillAnswer = async () => false
    expect(await fill([await stored()])).toEqual([])
    expect((await decisions()).map(([, origin]) => origin)).toEqual(['auto_fill'])
  })

  it('looks again before each item, so an answer given meanwhile is left alone', async () => {
    const real = deps.audit.fillAnswer
    deps.audit.fillAnswer = async (input) => {
      if (input.itemId === 'i1') book.personAnswers('i2', 'non_compliant')
      return real(input)
    }
    expect(await fill([await stored(), await stored({ itemId: 'i2' })])).toEqual(['i1'])
    expect((await decisions()).map(([id]) => id)).toEqual(['i1'])
  })

  it.each(['pending_review', 'approved', null])('writes nothing when the submission is %s', async (now) => {
    status = now
    expect(await fill([await stored()])).toEqual([])
    expect(await decisions()).toEqual([])
    expect(answers()).toEqual([])
  })

  it('stops when the audit is submitted between two items', async () => {
    const real = deps.audit.fillAnswer
    deps.audit.fillAnswer = async (input) => {
      status = 'pending_review'
      return real(input)
    }
    expect(await fill([await stored(), await stored({ itemId: 'i2' })])).toEqual(['i1'])
  })

  it('writes nothing without a head auditor to hold it, or for an item that is off the checklist', async () => {
    expect(await fill([await stored({ itemId: 'gone' })])).toEqual([])
    holder = null
    expect(await fill([await stored()])).toEqual([])
    expect(await decisions()).toEqual([])
  })

  it('goes on with the next item when one can’t be written, and says so in the log', async () => {
    const real = deps.audit.fillAnswer
    deps.audit.fillAnswer = async (input) => {
      if (input.itemId === 'i1') throw new Error('database unavailable')
      return real(input)
    }
    expect(await fill([await stored(), await stored({ itemId: 'i2' })])).toEqual(['i2'])
    expect(logged).toHaveBeenCalled()
  })

  it('never throws, whatever can’t be read', async () => {
    deps.audit.listAnswers = async () => { throw new Error('database unavailable') }
    expect(await fill([await stored()])).toEqual([])
    expect(logged).toHaveBeenCalled()
  })

  it('reads nothing when there is nothing to do', async () => {
    const read = vi.spyOn(deps.audit, 'listAnswers')
    expect(await fill([])).toEqual([])
    expect(await fill([await stored({ suggestedResult: null, quotes: [] })])).toEqual([])
    expect(read).not.toHaveBeenCalled()
  })
})
