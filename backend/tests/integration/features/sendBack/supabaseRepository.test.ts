import { beforeEach, describe, expect, it, vi } from 'vitest'
import { failNext, resetTables, tables } from '../../../helpers/fakeSupabase.js'
import { coreWorld, LOCKED, P, PI1, PI2, U } from '../../../fixtures/coreWorld.js'

vi.mock('dotenv/config', () => ({}))
vi.mock('../../../../src/config/supabase.js', async () => ({ supabase: (await import('../../../helpers/fakeSupabase.js')).supabase }))

const { sendBackRepository: repo, projectGate: gate } = await import('../../../../src/features/sendBack/supabaseRepository.js')

const T1 = '2027-01-02T10:00:00.000Z'
const T2 = '2027-01-02T11:00:00.000Z'
const row = (itemId: string, userId: string, note: string, sentAt = T1, answerWhenSent: string | null = null) => ({ projectId: P, itemId, userId, sentBy: U.head, note, sentAt, answerWhenSent })

beforeEach(() => resetTables({ ...coreWorld(), Item_Send_Back: [] }))

describe('the answer a note was sent about', () => {
  it('saves the answer with the note and reads it back', async () => {
    await repo.saveOpen([row(PI1, U.aud, 'look again', T1, 'non_compliant'), row(PI2, U.aud, 'and this', T1, null)])
    expect((await repo.list(P, U.aud)).map((r) => [r.note, r.answerWhenSent])).toEqual([['look again', 'non_compliant'], ['and this', null]])
  })

  it('reads the answers saved now on the questions asked about, in this project only', async () => {
    tables.Audit_Result = [
      { resultId: 'r1', projectId: P, itemId: PI1, userId: U.aud, result: 'partially' },
      { resultId: 'r2', projectId: P, itemId: PI2, userId: U.aud, result: 'compliant' },
      { resultId: 'r3', projectId: 'other-project', itemId: PI1, userId: U.aud, result: 'compliant' },
    ]
    expect(await repo.answersNow(P, [PI1])).toEqual([{ itemId: PI1, userId: U.aud, result: 'partially' }])
    expect(await repo.answersNow(P, [])).toEqual([])
  })
})

describe('saving send-backs', () => {
  it('adds one open record per question and auditor', async () => {
    await repo.saveOpen([row(PI1, U.aud, 'first'), row(PI1, U.aud2, 'first'), row(PI2, U.aud, 'second')])
    expect(tables.Item_Send_Back.map((r) => [r.itemId, r.userId, r.note, r.answeredAt ?? null])).toEqual([
      [PI1, U.aud, 'first', null], [PI1, U.aud2, 'first', null], [PI2, U.aud, 'second', null],
    ])
    expect(new Set(tables.Item_Send_Back.map((r) => r.id)).size).toBe(3)
  })

  it('keeps the earlier open note when the same question is sent to the same auditor again, and leaves the others', async () => {
    await repo.saveOpen([row(PI1, U.aud, 'old'), row(PI1, U.aud2, 'Bea keeps this')])
    await repo.saveOpen([row(PI1, U.aud, 'new', T2)])
    expect(tables.Item_Send_Back.map((r) => [r.userId, r.note, r.sentAt])).toEqual([[U.aud, 'old', T1], [U.aud2, 'Bea keeps this', T1], [U.aud, 'new', T2]])
  })

  it('keeps an answered record as history when the question is sent again', async () => {
    await repo.saveOpen([row(PI1, U.aud, 'round one')])
    await repo.markAnswered(P, U.aud, T2)
    await repo.saveOpen([row(PI1, U.aud, 'round two', T2)])
    expect(tables.Item_Send_Back.map((r) => [r.note, r.answeredAt ?? null])).toEqual([['round one', T2], ['round two', null]])
  })

  it('reports a database failure', async () => {
    failNext('Item_Send_Back', 'insert')
    await expect(repo.saveOpen([row(PI1, U.aud, 'x')])).rejects.toThrow(/database unavailable/)
  })
})

describe('reading and closing send-backs', () => {
  it('reads one auditor’s, or everyone’s, in one project', async () => {
    await repo.saveOpen([row(PI1, U.aud, 'for Ali'), row(PI2, U.aud2, 'for Bea')])
    tables.Item_Send_Back.push({ id: 'elsewhere', projectId: LOCKED, itemId: PI1, userId: U.aud, sentBy: U.head, note: 'other audit', sentAt: T1, answeredAt: null })
    expect((await repo.list(P, U.aud)).map((r) => r.note)).toEqual(['for Ali'])
    expect((await repo.list(P)).map((r) => r.note)).toEqual(['for Ali', 'for Bea'])
  })

  it('marks only that auditor’s open records in that project answered', async () => {
    await repo.saveOpen([row(PI1, U.aud, 'Ali'), row(PI2, U.aud2, 'Bea')])
    tables.Item_Send_Back.push({ id: 'elsewhere', projectId: LOCKED, itemId: PI1, userId: U.aud, sentBy: U.head, note: 'other audit', sentAt: T1, answeredAt: null })
    await repo.markAnswered(P, U.aud, T2)
    expect(tables.Item_Send_Back.map((r) => [r.note, r.answeredAt ?? null])).toEqual([['Ali', T2], ['Bea', null], ['other audit', null]])
  })

  it('gives each record in the shape the rules use', async () => {
    await repo.saveOpen([row(PI1, U.aud, 'Ali')])
    const [read] = await repo.list(P)
    expect(read).toEqual({ id: expect.any(String), projectId: P, itemId: PI1, userId: U.aud, sentBy: U.head, note: 'Ali', sentAt: T1, answeredAt: null, answerWhenSent: null })
  })
})

describe('the project gate', () => {
  it('reads the title, head auditor and status', async () => {
    expect(await gate.info(LOCKED)).toEqual({ title: 'Discord review', headAuditorId: U.head, submissionStatus: 'pending_review' })
    expect(await gate.info('00000000-0000-4000-8000-000000000999')).toBeNull()
  })

  it('takes an audit in review out of it, leaving the remarks alone', async () => {
    tables.Audit_Project.find((p) => p.projectId === LOCKED)!.submissionRemarks = 'earlier remark'
    await gate.reopen(LOCKED)
    expect(tables.Audit_Project.find((p) => p.projectId === LOCKED)).toMatchObject({ submissionStatus: 'rejected', projectStatus: 'in_progress', submissionRemarks: 'earlier remark' })
  })

  it('leaves an audit that is not in review alone', async () => {
    await gate.reopen(P)
    expect(tables.Audit_Project.find((p) => p.projectId === P)).toMatchObject({ submissionStatus: 'not_submitted', projectStatus: 'draft' })
  })
})
