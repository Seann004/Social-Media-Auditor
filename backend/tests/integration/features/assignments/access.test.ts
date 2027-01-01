import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetTables, tables } from '../../../helpers/fakeSupabase.js'
import { answer, coreWorld, G, GI1, GI2, id, P, PG, PI1, PI2, U } from '../../../fixtures/coreWorld.js'
import { divide, PI3, workWorld } from '../../../helpers/memoryWork.js'
import { loadCoreServer, quietConsole } from '../../../helpers/coreServer.js'

vi.mock('dotenv/config', () => ({}))
vi.mock('dotenv', () => ({ default: { config: () => ({}) }, config: () => ({}) }))
vi.mock('../../../../src/config/supabase.js', async () => ({ supabase: (await import('../../../helpers/fakeSupabase.js')).supabase }))

const { app, bearer } = await loadCoreServer()
const as = { head: bearer(U.head, 'head_auditor'), aud: bearer(U.aud, 'auditor'), aud2: bearer(U.aud2, 'auditor') }

const NOT_YOURS = 'This item is not assigned to you any more.'
const SUBMITTED = 'You have submitted your part. Ask the head auditor to send it back.'
const url = (path: string) => `/api/projects/${P}/${path}`
const get = (who: string, path: string) => request(app).get(url(path)).set('Authorization', who)
const giveAnswer = (who: string, itemId: string, result = 'compliant', notes = '') => request(app).post(url('results')).set('Authorization', who).send({ itemId, guidelineId: PG, result, notes })
const project = () => tables.Audit_Project.find((p) => p.projectId === P)!
const resultOf = (itemId: string, userId: string) => tables.Audit_Result.find((r) => r.itemId === itemId && r.userId === userId)?.result

/** Ali has PI1 and PI2, Bea has PI1 and PI3. */
const share = (submittedBy: string[] = []) => divide({ [U.aud]: [PI1, PI2], [U.aud2]: [PI1, PI3] }, submittedBy)

beforeEach(() => {
  resetTables(workWorld())
  quietConsole()
})
afterEach(() => vi.restoreAllMocks())

describe('saving on an item in a divided project', () => {
  const saves = {
    'an answer': (itemId: string) => giveAnswer(as.aud, itemId),
    findings: (itemId: string) => request(app).patch(url(`results/${itemId}/findings`)).set('Authorization', as.aud).send({ findings: 'Seen' }),
    'a picture': (itemId: string) => request(app).patch(url(`results/${itemId}/evidence`)).set('Authorization', as.aud).send({ images: [{ url: 'https://x/a.png', name: 'a.png' }] }),
    'a reused answer': (itemId: string) => request(app).post(url('suggestions/accept')).set('Authorization', as.aud).send({ itemIds: [itemId] }),
  }

  it.each(Object.entries(saves))('refuses %s on an item of someone else, and saves nothing', async (_what, save) => {
    share()
    tables.Audit_Result = [answer(P, PI3, U.aud, 'partially')]
    const before = structuredClone(tables.Audit_Result)
    const res = await save(PI3)
    expect(res.status).toBe(403)
    expect(res.body.error).toBe(NOT_YOURS)
    expect(tables.Audit_Result).toEqual(before)
  })

  it.each(Object.entries(saves))('refuses %s once the part is submitted', async (_what, save) => {
    share([U.aud])
    tables.Audit_Result = [answer(P, PI1, U.aud, 'partially')]
    const before = structuredClone(tables.Audit_Result)
    const res = await save(PI1)
    expect(res.status).toBe(409)
    expect(res.body.error).toBe(SUBMITTED)
    expect(tables.Audit_Result).toEqual(before)
  })

  it('saves on an own item, also while another auditor has submitted', async () => {
    share([U.aud2])
    expect((await giveAnswer(as.aud, PI1)).status).toBe(200)
    expect(resultOf(PI1, U.aud)).toBe('compliant')
  })

  it('leaves an undivided project, and one without migration 022, as it was', async () => {
    expect((await giveAnswer(as.aud, PI3)).status).toBe(200)
    resetTables(coreWorld())
    expect((await giveAnswer(as.aud, PI1)).status).toBe(200)
  })
})

describe('what a person is sent', () => {
  beforeEach(() => {
    share()
    tables.Audit_Result = [
      { ...answer(P, PI1, U.aud, 'compliant'), evidenceImages: [{ url: 'u1', name: 'mine' }] },
      { ...answer(P, PI1, U.aud2, 'non_compliant'), notes: 'secret note', findings: 'secret finding', evidenceImages: [{ url: 'u2', name: 'theirs' }] },
      answer(P, PI3, U.aud2, 'compliant'),
    ]
    tables.Checklist_Resolution = [{ projectId: P, itemId: PI1, resolvedBy: U.head, resolvedStatus: 'compliant', notes: 'final', resolvedAt: '2027-01-02' }]
  })
  const idsOf = (rows: { itemId: string }[]) => rows.map((r) => r.itemId).sort()

  it('gives an auditor only their own items', async () => {
    expect(idsOf((await get(as.aud, 'checklist')).body)).toEqual([PI1, PI2].sort())
    expect(idsOf((await get(as.head, 'checklist')).body)).toEqual([PI1, PI2, PI3].sort())
  })

  it('gives every item in an undivided project', async () => {
    Object.assign(project(), { workDivided: false })
    expect((await get(as.aud, 'checklist')).body).toHaveLength(3)
    expect((await get(as.aud, 'results')).body).toHaveLength(3)
    expect((await get(as.aud, 'resolutions')).body).toHaveLength(1)
  })

  it.each(['not_submitted', 'pending_review', 'rejected'])('keeps the answers, findings, notes and pictures of others, and the final answers of their questions, away while %s', async (submissionStatus) => {
    project().submissionStatus = submissionStatus
    tables.Checklist_Resolution.push({ projectId: P, itemId: PI3, resolvedBy: U.head, resolvedStatus: 'non_compliant', notes: 'secret final', resolvedAt: '2027-01-02' })
    const results = await get(as.aud, 'results')
    expect(results.body.map((r: any) => r.userId)).toEqual([U.aud])
    expect(JSON.stringify(results.body)).not.toContain('secret')
    expect((await get(as.aud, `evidence?itemIds=${PI1},${PI3}`)).body).toEqual([{ itemId: PI1, userId: U.aud, images: [{ url: 'u1', name: 'mine' }] }])
    // The final answer of their own question reaches them, so that a flag they raised gets its answer.
    expect((await get(as.aud, 'resolutions')).body.map((r: any) => [r.itemId, r.notes])).toEqual([[PI1, 'final']])
  })

  it('gives them after approval', async () => {
    project().submissionStatus = 'approved'
    expect((await get(as.aud, 'results')).body).toHaveLength(3)
    expect((await get(as.aud, `evidence?itemIds=${PI1}`)).body).toHaveLength(2)
    expect((await get(as.aud, 'resolutions')).body).toHaveLength(1)
    expect((await get(as.aud, 'checklist')).body).toHaveLength(3)
  })

  it('always gives the head auditor everything', async () => {
    expect((await get(as.head, 'results')).body).toHaveLength(3)
    expect((await get(as.head, `evidence?itemIds=${PI1}`)).body).toHaveLength(2)
    expect((await get(as.head, 'resolutions')).body).toEqual([expect.objectContaining({ itemId: PI1, lookAgain: false })])
  })
})

describe('which answers count', () => {
  beforeEach(() => { tables.Audit_Result = [answer(P, PI1, U.aud, 'compliant'), answer(P, PI1, U.aud2, 'non_compliant'), answer(P, PI3, U.aud2, 'compliant')] })
  const marks = async (who: string) => Object.fromEntries((await get(who, 'results')).body.map((r: any) => [`${r.itemId}|${r.userId}`, r.counts ?? true]))

  it('marks the answers of auditors who are not on the item', async () => {
    divide({ [U.aud]: [PI1] })
    const before = await marks(as.head)
    expect(before[`${PI1}|${U.aud}`]).toBe(true)
    expect(Object.entries(before).filter(([key]) => key !== `${PI1}|${U.aud}`).every(([, counts]) => counts === false)).toBe(true)
  })

  it('marks them after approval for an auditor too', async () => {
    divide({ [U.aud]: [PI1] })
    project().submissionStatus = 'approved'
    expect(Object.values(await marks(as.aud))).toContain(false)
  })

  it('marks nothing in an undivided project', async () => {
    Object.assign(project(), { workDivided: false })
    expect(Object.values(await marks(as.head))).not.toContain(false)
  })
})

describe('linked items', () => {
  const PI4 = id(46)
  beforeEach(() => {
    // PI4 is a copy of GI2, which an admin linked with GI1, the origin of PI1.
    tables.Checklist_Item.push({ itemId: PI4, checklistId: 'pcl', originalItemId: GI2, category: 'Privacy', itemDescription: 'Linked', severity: 'major', reference: 'Clause 11' })
    tables.Checklist_Item = tables.Checklist_Item.filter((i) => i.itemId !== PI2)
    tables.Item_Mapping = [{ mappingId: 'm1', itemIdA: GI1, itemIdB: GI2, relation: 'equivalent', confidence: 1, status: 'confirmed', createdAt: '2026-01-01T00:00:00Z' }]
    void G
  })

  it('fills in a linked item that the auditor has too', async () => {
    divide({ [U.aud]: [PI1, PI4] })
    const res = await giveAnswer(as.aud, PI1)
    expect(res.body.filledIn.map((f: any) => f.itemId)).toEqual([PI4])
    expect(resultOf(PI4, U.aud)).toBe('compliant')
  })

  it("leaves one that someone else has alone, when answering and when catching up", async () => {
    divide({ [U.aud]: [PI1], [U.aud2]: [PI4] })
    expect((await giveAnswer(as.aud, PI1)).body.filledIn).toEqual([])
    const caughtUp = await request(app).post(url('suggestions/fill-in')).set('Authorization', as.aud)
    expect(caughtUp.body.filledIn).toEqual([])
    expect((await get(as.aud, 'suggestions')).body).toEqual([])
    expect(tables.Audit_Result).toHaveLength(1)
  })

  it("copies only the auditor's own pictures to a linked item", async () => {
    divide({ [U.aud]: [PI1, PI4], [U.aud2]: [PI1] })
    const withPicture = (userId: string, name: string) => ({ ...answer(P, PI1, userId, 'compliant'), evidenceCount: 1, evidenceImages: [{ url: `https://x/${name}`, name }] })
    tables.Audit_Result = [withPicture(U.aud2, 'bea.png'), withPicture(U.aud, 'ali.png')]
    await request(app).post(url('suggestions/fill-in')).set('Authorization', as.aud)
    const copied = tables.Audit_Result.find((r) => r.itemId === PI4 && r.userId === U.aud)
    expect(copied?.evidenceImages.map((i: { name: string }) => i.name)).toEqual(['ali.png'])
  })

  it('no longer changes one that was taken away', async () => {
    divide({ [U.aud]: [PI1] })
    tables.Audit_Result = [answer(P, PI1, U.aud, 'compliant'), answer(P, PI4, U.aud, 'compliant')]
    await giveAnswer(as.aud, PI1, 'non_compliant')
    expect(resultOf(PI4, U.aud)).toBe('compliant')
  })

  it('marks the final answer of a linked item it fills in', async () => {
    divide({ [U.aud]: [PI1, PI4] })
    tables.Checklist_Resolution = [{ projectId: P, itemId: PI4, resolvedStatus: 'compliant', lookAgain: false }]
    await giveAnswer(as.aud, PI1)
    expect(tables.Checklist_Resolution[0].lookAgain).toBe(true)
  })
})

describe('the final answer of the head auditor', () => {
  const lookAgain = () => tables.Checklist_Resolution[0].lookAgain
  beforeEach(() => {
    share()
    tables.Audit_Result = [answer(P, PI1, U.aud, 'compliant'), answer(P, PI1, U.aud2, 'non_compliant')]
    tables.Checklist_Resolution = [{ resolutionId: 's1', projectId: P, itemId: PI1, resolvedStatus: 'compliant', notes: 'why', lookAgain: false }]
  })

  it('is to be looked at again when an answer behind it changes', async () => {
    await giveAnswer(as.aud, PI1, 'partially')
    expect(lookAgain()).toBe(true)
  })

  it('stays settled when only a note changes', async () => {
    await giveAnswer(as.aud, PI1, 'compliant', 'a note')
    expect(lookAgain()).toBe(false)
  })

  it('is settled again by a new final answer', async () => {
    tables.Checklist_Resolution[0].lookAgain = true
    const res = await request(app).post(url(`results/${PI1}/resolve`)).set('Authorization', as.head).send({ status: 'partially', notes: '' })
    expect(res.status).toBe(200)
    expect(tables.Checklist_Resolution[0]).toMatchObject({ resolvedStatus: 'partially', lookAgain: false })
  })

  it('never changes in an undivided project', async () => {
    Object.assign(project(), { workDivided: false })
    await giveAnswer(as.aud, PI1, 'partially')
    expect(lookAgain()).toBe(false)
  })

  it('can be given on a database without migration 022', async () => {
    resetTables(coreWorld())
    await request(app).post(url(`results/${PI1}/resolve`)).set('Authorization', as.head).send({ status: 'partially', notes: '' })
    expect(tables.Checklist_Resolution[0]).not.toHaveProperty('lookAgain')
  })
})
