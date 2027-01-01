import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetTables, tables } from '../../../helpers/fakeSupabase.js'
import { answer, id, P, PI1, PI2, U } from '../../../fixtures/coreWorld.js'
import { fillIn } from '../../../fixtures/filledAnswers.js'
import { divide, PI3, workWorld } from '../../../helpers/memoryWork.js'
import { loadCoreServer, quietConsole } from '../../../helpers/coreServer.js'

vi.mock('dotenv/config', () => ({}))
vi.mock('dotenv', () => ({ default: { config: () => ({}) }, config: () => ({}) }))
vi.mock('../../../../src/config/supabase.js', async () => ({ supabase: (await import('../../../helpers/fakeSupabase.js')).supabase }))

const { app, bearer } = await loadCoreServer()
const as = { head: bearer(U.head, 'head_auditor'), other: bearer(U.headOther, 'head_auditor'), ali: bearer(U.aud, 'auditor'), mei: bearer(U.aud2, 'auditor') }
const get = async (who: string, path: string) => (await request(app).get(`/api/${path}`).set('Authorization', who)).body
const summary = async (who: string) => (await get(who, `projects/compliance-summary?ids=${P}`))[P]
const project = () => tables.Audit_Project.find((p) => p.projectId === P)!
const gave = (userId: string, result: string, ...itemIds: string[]) => void tables.Audit_Result.push(...itemIds.map((i) => answer(P, i, userId, result)))

beforeEach(() => {
  resetTables(workWorld())
  quietConsole()
})
afterEach(() => vi.restoreAllMocks())

describe('the scores of a divided project', () => {
  /** Ali: PI1, PI3. Mei: PI1, PI2. Mei also once answered PI3, which doesn't count. */
  beforeEach(() => {
    divide({ [U.aud]: [PI1, PI3], [U.aud2]: [PI1, PI2] })
    gave(U.aud, 'compliant', PI1, PI3)
    gave(U.aud2, 'non_compliant', PI1, PI3)
    gave(U.aud2, 'partially', PI2)
    fillIn(PI2, { result: 'compliant' })
  })

  it('leave out answers that stopped counting, and those of the AI', async () => {
    // PI1 is disputed (0.5), PI2 is partly (0.5), PI3 is compliant (1).
    expect(await summary(as.head)).toEqual({ percentage: 66.7, answered: 2, total: 3 })
    expect((await get(as.head, `projects/${P}/compliance-scores`))[0]).toMatchObject({ scorePercentage: 66.7, answeredItems: 2, disputedItems: 1, kappaSharedItems: 1 })
    expect(await get(as.head, `projects/${P}/reliability`)).toMatchObject({ sharedItems: 1, raterCount: 2 })
  })

  it('leave out a final answer that must be looked at again', async () => {
    tables.Checklist_Resolution.push({ projectId: P, itemId: PI1, resolvedStatus: 'compliant', lookAgain: false })
    expect((await summary(as.head)).percentage).toBe(83.3)
    tables.Checklist_Resolution[0].lookAgain = true
    expect((await summary(as.head)).percentage).toBe(66.7)
    expect((await get(as.head, `projects/${P}/compliance-scores`))[0].scorePercentage).toBe(66.7)
  })

  it('give an auditor their own part until approval, without agreement or final answers', async () => {
    tables.Checklist_Resolution.push({ projectId: P, itemId: PI1, resolvedStatus: 'compliant', lookAgain: false })
    expect(await summary(as.mei)).toEqual({ percentage: 25, answered: 2, total: 2, ownPart: true })
    expect((await get(as.mei, `projects/${P}/compliance-scores`))[0]).toMatchObject({ totalItems: 2, answeredItems: 2, scorePercentage: 25, disputedItems: 0, kappa: null, kappaSharedItems: 0 })
    expect(await get(as.mei, `projects/${P}/reliability`)).toEqual({ kappa: null, sharedItems: 0, raterCount: 1, byGuideline: {} })
    project().submissionStatus = 'approved'
    expect(await summary(as.mei)).toEqual({ percentage: 83.3, answered: 3, total: 3 })
  })

  it('say on the report list whose score it is', async () => {
    tables.Audit_Report.push({ reportId: 'r', projectId: P, userId: U.head, timeGenerated: '2027-01-01T00:00:00Z' })
    expect(await get(as.mei, 'reports')).toMatchObject([{ projectId: P, scorePercentage: 25, ownPart: true }])
    expect(await get(as.head, 'reports')).toEqual(expect.arrayContaining([expect.objectContaining({ projectId: P, scorePercentage: 66.7, ownPart: false })]))
  })
})

describe('GET /api/projects/:id/auditor-results', () => {
  const results = (who: string) => get(who, `projects/${P}/auditor-results`)
  /** More items, so that an auditor can have six. */
  const more = [60, 61, 62].map(id)
  const addItems = () => void tables.Checklist_Item.push(...more.map((itemId) => ({ itemId, checklistId: 'pcl', category: 'Age', itemDescription: itemId, severity: 'major', reference: null })))

  it('gives the figures of the example: 70% for Ali, and 50% for Mei once she submits', async () => {
    addItems()
    const all = [PI1, PI2, PI3, ...more]
    divide({ [U.aud]: all, [U.aud2]: [PI1, PI2, PI3] }, [U.aud])
    gave(U.aud, 'compliant', PI1, PI2, PI3)
    gave(U.aud, 'partially', more[0])
    gave(U.aud, 'non_compliant', more[1])
    gave(U.aud, 'not_applicable', more[2])
    gave(U.aud2, 'compliant', PI1)
    gave(U.aud2, 'non_compliant', PI2)
    const { auditors, filledByAi } = await results(as.head)
    expect(filledByAi).toBe(0)
    // Bea is still working: her answers show live, and count in no score or agreement yet.
    expect(auditors).toMatchObject([
      { userId: U.aud, name: 'Ali Auditor', onProject: true, assigned: 6, done: 6, compliant: 3, partially: 1, nonCompliant: 1, notApplicable: 1, flagged: 0, score: 70, kappa: null, sharedItems: 0, status: 'submitted' },
      { userId: U.aud2, name: 'Bea Auditor', onProject: true, assigned: 3, done: 2, compliant: 1, nonCompliant: 1, score: null, kappa: null, sharedItems: 0, status: 'in_progress' },
    ])

    tables.Auditor_Submission.push({ projectId: P, userId: U.aud2, submittedAt: '2027-01-03T00:00:00Z' })
    const after = (await results(as.head)).auditors
    expect(after).toMatchObject([
      { userId: U.aud, score: 70, sharedItems: 2, status: 'submitted' },
      { userId: U.aud2, score: 50, sharedItems: 2, status: 'submitted' },
    ])
    expect(after[0].kappa).toBe(after[1].kappa)
  })

  it('leaves out the head auditor, who is a member of their own project', async () => {
    tables.Project_Member.push({ projectId: P, userId: U.head })
    const { auditors } = await results(as.head)
    expect(auditors.map((a: { userId: string }) => a.userId)).toEqual([U.aud, U.aud2])
  })

  it('has no score or agreement where there is nothing to work with', async () => {
    divide({ [U.aud]: [PI1], [U.aud2]: [PI2] })
    gave(U.aud, 'needs_review', PI1)
    expect((await results(as.head)).auditors).toMatchObject([
      { flagged: 1, done: 1, score: null, kappa: null, sharedItems: 0, status: 'in_progress' },
      { done: 0, score: null, status: 'not_started' },
    ])
  })

  it('counts what the AI filled in apart, and lists someone who left the project apart', async () => {
    divide({ [U.aud]: [PI1, PI2, PI3] })
    fillIn(PI1)
    tables.Project_Member = tables.Project_Member.filter((m) => m.userId !== U.aud2)
    gave(U.aud2, 'compliant', PI2)
    const { auditors, filledByAi } = await results(as.head)
    expect(filledByAi).toBe(1)
    expect(auditors).toMatchObject([
      { userId: U.aud, assigned: 3, done: 0 },
      { userId: U.aud2, onProject: false, assigned: 0, done: 1, compliant: 1, score: 100 },
    ])
  })

  it('works for an undivided project: everyone has every item that is on', async () => {
    tables.Checklist_Item.find((i) => i.itemId === PI3)!.category = '__deactivated__Age'
    gave(U.aud, 'compliant', PI1, PI2, PI3)
    expect((await results(as.head)).auditors).toMatchObject([
      { userId: U.aud, assigned: 2, done: 2, status: 'in_progress' },
      { userId: U.aud2, assigned: 2, done: 0, status: 'not_started' },
    ])
    project().submissionStatus = 'pending_review'
    expect((await results(as.head)).auditors.map((a: { status: string }) => a.status)).toEqual(['submitted', 'submitted'])
  })

  it('works before migration 022', async () => {
    for (const p of tables.Audit_Project) delete p.workDivided
    gave(U.aud, 'compliant', PI1)
    expect((await results(as.head)).auditors).toMatchObject([{ assigned: 3, done: 1 }, { done: 0 }])
  })

  it('is only for the head auditor of the project', async () => {
    for (const who of [as.ali, as.other]) {
      const res = await request(app).get(`/api/projects/${P}/auditor-results`).set('Authorization', who)
      expect([403, 404]).toContain(res.status)
      expect(res.body.auditors).toBeUndefined()
    }
  })
})

