import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAuditData } from '../../../src/features/evidence/auditData.js'
import { recordDecision, type DecisionDeps, type DecisionInput } from '../../../src/features/evidence/decisions.js'
import { afterNext, failNext, resetTables, supabase, tables } from '../../helpers/fakeSupabase.js'
import { answer, coreWorld, P, PG, PI1, PI2, U } from '../../fixtures/coreWorld.js'
import { AI_PICTURE, AI_REASON, autoFill, fillIn, heldAnswer } from '../../fixtures/filledAnswers.js'

vi.mock('../../../src/config/supabase.js', async () => ({ supabase: (await import('../../helpers/fakeSupabase.js')).supabase }))

const { filledAnswersOf, isFilledByAi, takeOverFilledAnswer } = await import('../../../src/services/filledAnswers.js')
const db = await import('../../../src/services/dbService.js')

const PHOTO = { url: 'https://store.test/photo.png', name: 'photo.png' }
const rowsOf = (itemId = PI1) => tables.Audit_Result.filter((r) => r.itemId === itemId)
/** Another auditor takes the AI's answer over right after it was read. What was read stays as it was. */
const takenOverMeanwhile = () => afterNext('Audit_Result', 'select', () => { tables.Audit_Result = tables.Audit_Result.map((r) => (r.userId === U.head ? { ...r, userId: U.aud2 } : r)) })

beforeEach(() => { resetTables(coreWorld()) })

describe('filledAnswersOf', () => {
  it('names the items whose latest decision is the AI filling in, and the head auditor holding their answers', async () => {
    tables.AI_Suggestion_Decision = [autoFill(PI1), autoFill('other-project-item', { projectId: 'another' })]

    const filled = await filledAnswersOf(P)

    expect(filled).toEqual({ holderId: U.head, itemIds: new Set([PI1]) })
    expect(isFilledByAi({ itemId: PI1, userId: U.head }, filled)).toBe(true)
    expect(isFilledByAi({ itemId: PI1, userId: U.aud }, filled)).toBe(false)
    expect(isFilledByAi({ itemId: PI2, userId: U.head }, filled)).toBe(false)
  })

  it.each([
    ["a person's decision after it", '2026-12-26T11:00:00.000Z', false],
    ["a person's decision before it", '2026-12-26T09:00:00.000Z', true],
    ["a person's later decision, written with another time zone", '2026-12-26T09:30:00.000-08:00', false],
  ])('%s', async (_name, decidedAt, stillTheAis) => {
    tables.AI_Suggestion_Decision = [autoFill(PI1), autoFill(PI1, { id: 'person', userId: U.aud, origin: 'card', decidedAt })]

    expect((await filledAnswersOf(P)).itemIds.has(PI1)).toBe(stillTheAis)
  })

  it('finds the AI mark among more than a thousand decisions', async () => {
    const older = Array.from({ length: 1200 }, (_, i) => autoFill(`item-${i}`, { id: `p-${i}`, origin: 'card', userId: U.aud }))
    tables.AI_Suggestion_Decision = [...older, autoFill(PI1)]

    expect([...(await filledAnswersOf(P)).itemIds]).toEqual([PI1])
  })

  it.each(['42P01', 'PGRST205'])('a database without the evidence tables (%s) has no AI answers', async (code) => {
    failNext('AI_Suggestion_Decision', 'select', { code, message: 'no such table' })

    expect((await filledAnswersOf(P)).itemIds.size).toBe(0)
  })

  it('says so when a read fails', async () => {
    failNext('AI_Suggestion_Decision', 'select')
    await expect(filledAnswersOf(P)).rejects.toBeTruthy()
    tables.AI_Suggestion_Decision = [autoFill(PI1)]
    failNext('Audit_Project', 'select')
    await expect(filledAnswersOf(P)).rejects.toBeTruthy()
  })
})

describe('takeOverFilledAnswer', () => {
  it('makes the row the auditor’s, with the reason and pictures, when the answer stays', async () => {
    fillIn()
    await takeOverFilledAnswer(P, PI1, U.aud, 'compliant')
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, findings: AI_REASON, evidenceImages: [AI_PICTURE] })])
  })

  it('drops the reason and pictures when the answer is another one', async () => {
    fillIn()
    await takeOverFilledAnswer(P, PI1, U.aud, 'non_compliant')
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, findings: null, evidenceImages: [] })])
  })

  it('removes the AI’s answer when the auditor has one of their own', async () => {
    fillIn()
    tables.Audit_Result.push({ ...answer(P, PI1, U.aud, 'partially'), findings: 'Mine' })
    await takeOverFilledAnswer(P, PI1, U.aud, null)
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, result: 'partially', findings: 'Mine' })])
  })

  it('removes it too when the auditor’s own answer arrives at that very moment', async () => {
    fillIn()
    afterNext('Audit_Result', 'select', () => tables.Audit_Result.push(answer(P, PI1, U.aud, 'partially')))
    failNext('Audit_Result', 'update', { code: '23505', message: 'duplicate key value violates unique constraint' })
    await takeOverFilledAnswer(P, PI1, U.aud, 'compliant')
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, result: 'partially' })])
  })

  it('leaves an answer that a head auditor gave by hand, and the answers of other auditors', async () => {
    tables.Audit_Result.push(heldAnswer(PI1), { ...answer(P, PI2, U.aud2, 'compliant'), findings: 'Bea' })
    tables.AI_Suggestion_Decision = [autoFill(PI2)]
    const before = structuredClone(tables.Audit_Result)
    await takeOverFilledAnswer(P, PI1, U.aud, 'non_compliant')
    await takeOverFilledAnswer(P, PI2, U.aud, 'non_compliant')
    expect(tables.Audit_Result).toEqual(before)
  })

  it('leaves the answer to the first of two auditors who save at the same moment', async () => {
    fillIn()
    takenOverMeanwhile()
    await takeOverFilledAnswer(P, PI1, U.aud, 'compliant')
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud2, findings: AI_REASON })])
  })

  it('removes nothing that another auditor has just taken over', async () => {
    fillIn()
    tables.Audit_Result.push(answer(P, PI1, U.aud, 'partially'))
    takenOverMeanwhile()
    await takeOverFilledAnswer(P, PI1, U.aud, null)
    expect(rowsOf().map((r) => r.userId)).toEqual([U.aud2, U.aud])
  })

  it('never removes the answer when the head auditor holding it saves something', async () => {
    fillIn()
    await takeOverFilledAnswer(P, PI1, U.head, 'compliant')
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.head, findings: AI_REASON })])
  })

  it.each(['select', 'update', 'delete'] as const)('says so when the %s fails', async (op) => {
    fillIn()
    if (op === 'delete') tables.Audit_Result.push(answer(P, PI1, U.aud, 'compliant'))
    failNext('Audit_Result', op)
    await expect(takeOverFilledAnswer(P, PI1, U.aud, 'compliant')).rejects.toBeTruthy()
  })
})

describe('an auditor saves something on an item the AI filled in', () => {
  beforeEach(() => fillIn())

  it('a note: the answer is theirs, with the AI’s reason and picture', async () => {
    await db.upsertAuditResult(P, PI1, U.aud, PG, 'compliant', 'Seen on my phone too')
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, result: 'compliant', notes: 'Seen on my phone too', findings: AI_REASON, evidenceImages: [AI_PICTURE] })])
  })

  it('another answer: theirs, without the AI’s reason and picture', async () => {
    await db.upsertAuditResult(P, PI1, U.aud, PG, 'non_compliant')
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, result: 'non_compliant', findings: null, evidenceImages: [] })])
  })

  it('a finding: theirs, with the picture', async () => {
    await db.saveAuditFindings(P, PI1, U.aud, 'Also off for adults')
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, result: 'compliant', findings: 'Also off for adults', evidenceImages: [AI_PICTURE] })])
  })

  it.each([['nothing', ''], ['only spaces', '  '], ['the AI’s own text', AI_REASON], ['the AI’s own text and a space', `${AI_REASON} `]])('%s in the findings box: still the AI’s', async (_name, text) => {
    await db.saveAuditFindings(P, PI1, U.aud, text)
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.head, findings: AI_REASON })])
  })

  it('a photo: theirs, with the AI’s picture and the new one once each', async () => {
    await db.saveEvidenceImages(P, PI1, U.aud, [{ ...AI_PICTURE, url: 'https://store.test/a.png?signed-again' }, PHOTO])
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, findings: AI_REASON, evidenceImages: [AI_PICTURE, PHOTO] })])
  })

  it('a second photo replaces the list, as for every answer', async () => {
    await db.saveEvidenceImages(P, PI1, U.aud, [PHOTO])
    await db.saveEvidenceImages(P, PI1, U.aud, [PHOTO])
    expect(rowsOf()[0].evidenceImages).toEqual([PHOTO])
  })

  it('no photo at all: still the AI’s', async () => {
    await db.saveEvidenceImages(P, PI1, U.aud, [])
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.head, evidenceImages: [AI_PICTURE] })])
  })

  it('an auditor with an answer of their own can still empty their findings and photos', async () => {
    tables.Audit_Result.push({ ...answer(P, PI1, U.aud, 'compliant'), findings: 'Mine', evidenceImages: [PHOTO] })
    await db.saveAuditFindings(P, PI1, U.aud, '')
    await db.saveEvidenceImages(P, PI1, U.aud, [])
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, findings: null, evidenceImages: [] })])
  })

  it('a locked audit stays as it is', async () => {
    tables.Audit_Project.find((p) => p.projectId === P)!.submissionStatus = 'pending_review'
    await expect(db.upsertAuditResult(P, PI1, U.aud, PG, 'compliant')).rejects.toBeInstanceOf(db.EditLockedError)
    await expect(db.saveAuditFindings(P, PI1, U.aud, 'x')).rejects.toBeInstanceOf(db.EditLockedError)
    await expect(db.saveEvidenceImages(P, PI1, U.aud, [PHOTO])).rejects.toBeInstanceOf(db.EditLockedError)
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.head })])
  })
})

describe('the AI fills in while an auditor saves', () => {
  const theirs = () => tables.Audit_Result.push({ ...answer(P, PI1, U.aud, 'partially'), findings: 'Mine' })

  it('their first answer: one answer, theirs', async () => {
    afterNext('Audit_Result', 'insert', () => fillIn())
    await db.upsertAuditResult(P, PI1, U.aud, PG, 'non_compliant', 'my note')
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, result: 'non_compliant', notes: 'my note' })])
  })

  it.each([
    ['their finding', () => db.saveAuditFindings(P, PI1, U.aud, 'Changed')],
    ['their photo', () => db.saveEvidenceImages(P, PI1, U.aud, [PHOTO])],
  ])('%s: one answer, theirs', async (_name, save) => {
    theirs()
    afterNext('Audit_Result', 'update', () => fillIn())
    await save()
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, result: 'partially' })])
  })
})

describe('an auditor decides on an answer the AI filled in', () => {
  const suggestion = { id: 's1', runId: 'run1', projectId: P, itemId: PI1, suggestedResult: 'yes' as const, reason: AI_REASON, confidence: 'high' as const, flags: [], passageIdsSent: [], originSuggestionId: null, source: 'app' as const, quotes: [{ id: 'q1', passageId: 'x', pageId: null, quoteText: 'Private account: on', verified: true, highlightScreenshotPath: 'p/run1/a.png' }] }
  const repo = {
    getSuggestion: async () => suggestion,
    addDecision: async (input: object) => {
      const row = { ...input, id: 'theirs', decidedAt: '2026-12-27T10:00:00.000Z' }
      tables.AI_Suggestion_Decision.push(row)
      return row
    },
  }
  const deps = { repo, screenshots: { signedUrl: async () => 'https://store.test/a.png?again' }, audit: createAuditData({ db: async () => db, client: () => supabase as never }) } as unknown as DecisionDeps
  const decide = (input: Partial<DecisionInput>) => recordDecision({ suggestionId: 's1', userId: U.aud, decision: 'accepted', origin: 'card', ...input }, deps)

  beforeEach(() => fillIn())

  it('keeps it: the answer and the decision are theirs, with one picture', async () => {
    await decide({})
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, result: 'compliant', findings: AI_REASON, evidenceImages: [AI_PICTURE] })])
    expect((await db.fetchAuditResults(P)).map((r) => r.filledByAi)).toEqual([false])
    expect((await filledAnswersOf(P)).itemIds.size).toBe(0)
  })

  it('keeps it with a note and a finding they had typed', async () => {
    await decide({ origin: 'answer_button', notes: 'Checked', findings: 'On my phone too' })
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, notes: 'Checked', findings: 'On my phone too' })])
  })

  it('changes it with a reason: their answer, without the AI’s reason and picture', async () => {
    await decide({ decision: 'overridden', finalResult: 'non_compliant', overrideReason: 'It was off for me' })
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.aud, result: 'non_compliant', findings: null, evidenceImages: [] })])
  })

  it('changes nothing without a reason, or when a request calls itself the AI’s', async () => {
    await expect(decide({ decision: 'overridden', finalResult: 'non_compliant' })).rejects.toMatchObject({ status: 422 })
    await expect(decide({ origin: 'auto_fill' as never })).rejects.toMatchObject({ status: 422 })
    expect(rowsOf()).toEqual([expect.objectContaining({ userId: U.head })])
  })
})
