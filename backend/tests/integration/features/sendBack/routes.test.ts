import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetTables, tables } from '../../../helpers/fakeSupabase.js'
import { answer, P, PI1, PI2, U } from '../../../fixtures/coreWorld.js'
import { divide, workWorld } from '../../../helpers/memoryWork.js'
import { loadCoreServer, quietConsole } from '../../../helpers/coreServer.js'

vi.mock('dotenv/config', () => ({}))
vi.mock('dotenv', () => ({ default: { config: () => ({}) }, config: () => ({}) }))
vi.mock('../../../../src/config/supabase.js', async () => ({ supabase: (await import('../../../helpers/fakeSupabase.js')).supabase }))

const { app, bearer } = await loadCoreServer()
const as = {
  head: bearer(U.head, 'head_auditor'),
  headOther: bearer(U.headOther, 'head_auditor'),
  aud: bearer(U.aud, 'auditor'),
  aud2: bearer(U.aud2, 'auditor'),
}

const send = (who: string, body: unknown) => request(app).post(`/api/projects/${P}/send-back`).set('Authorization', who).send(body as object)
const list = (who: string) => request(app).get(`/api/projects/${P}/send-backs`).set('Authorization', who)
const project = () => tables.Audit_Project.find((p) => p.projectId === P)!
const notices = (kind: string) => (tables.Notification ?? []).filter((n) => n.kind === kind)

/** P split between Ali (PI1) and Bea (PI2), both parts in, the audit in review. */
function splitInReview(): void {
  divide({ [U.aud]: [PI1], [U.aud2]: [PI2] }, [U.aud, U.aud2])
  Object.assign(project(), { submissionStatus: 'pending_review', projectStatus: 'under_review', projectTitle: 'TEST audit' })
  tables.Audit_Result.push(answer(P, PI1, U.aud, 'needs_review'), answer(P, PI2, U.aud2, 'compliant'))
}

beforeEach(() => {
  resetTables({ ...workWorld(), Item_Send_Back: [], Notification: [] })
  quietConsole()
})
afterEach(() => vi.restoreAllMocks())

describe('POST /api/projects/:id/send-back', () => {
  it('sends questions back: saves them, opens the part, leaves review and tells the auditor', async () => {
    splitInReview()
    const res = await send(as.head, { items: [{ itemId: PI1, note: 'Check the age gate on the sign-up page.' }] })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ success: true, sentTo: [U.aud], count: 1 })
    expect(tables.Item_Send_Back.map((r) => [r.itemId, r.userId, r.sentBy, r.note, r.answeredAt ?? null])).toEqual([[PI1, U.aud, U.head, 'Check the age gate on the sign-up page.', null]])
    expect(tables.Auditor_Submission.map((s) => s.userId)).toEqual([U.aud2])
    expect(project()).toMatchObject({ submissionStatus: 'rejected', projectStatus: 'in_progress' })
    expect(notices('questions_sent_back').map((n) => [n.userId, n.title, n.link])).toEqual([[U.aud, 'The head auditor sent back 1 question in TEST audit', `/projects/${P}`]])
  })

  it.each([
    ['no list', {}],
    ['a list that is not a list', { items: 'PI1' }],
    ['a question that is not an id', { items: [{ itemId: 'q1', note: 'x' }] }],
    ['a note that is not text', { items: [{ itemId: PI1, note: 5 }] }],
  ])('refuses %s as not valid', async (_what, body) => {
    splitInReview()
    const res = await send(as.head, body)
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/not valid/)
    expect(tables.Item_Send_Back).toHaveLength(0)
  })

  it('gives the rules’ own message, such as for a blank note', async () => {
    splitInReview()
    const res = await send(as.head, { items: [{ itemId: PI1, note: '   ' }] })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/Write a note/)
  })

  it.each([['an auditor', 'aud'], ['the head auditor of another audit', 'headOther']] as const)('refuses %s', async (_who, key) => {
    splitInReview()
    const res = await send(as[key], { items: [{ itemId: PI1, note: 'x' }] })
    expect(res.status).toBe(403)
    expect(tables.Item_Send_Back).toHaveLength(0)
    expect(project().submissionStatus).toBe('pending_review')
  })
})

describe('GET /api/projects/:id/send-backs', () => {
  it('gives the head auditor every send-back, and an auditor only their own', async () => {
    splitInReview()
    await send(as.head, { items: [{ itemId: PI1, note: 'for Ali' }, { itemId: PI2, note: 'for Bea' }] })
    const head = await list(as.head)
    expect(head.status).toBe(200)
    expect(head.body.sendBacks.map((r: { note: string }) => r.note)).toEqual(['for Ali', 'for Bea'])
    expect((await list(as.aud)).body.sendBacks.map((r: { note: string }) => r.note)).toEqual(['for Ali'])
    expect((await list(as.aud2)).body.sendBacks.map((r: { note: string }) => r.note)).toEqual(['for Bea'])
  })

  it('refuses someone outside the audit', async () => {
    expect((await list(as.headOther)).status).toBe(403)
  })
})

describe('submitting again closes the send-backs', () => {
  it('marks only that auditor’s send-backs answered when they submit their part', async () => {
    splitInReview()
    await send(as.head, { items: [{ itemId: PI1, note: 'for Ali' }, { itemId: PI2, note: 'for Bea' }] })
    const res = await request(app).post(`/api/projects/${P}/submit`).set('Authorization', as.aud)
    expect(res.status).toBe(200)
    expect(tables.Item_Send_Back.map((r) => [r.note, r.answeredAt === null || r.answeredAt === undefined ? 'open' : 'answered'])).toEqual([['for Ali', 'answered'], ['for Bea', 'open']])
  })

  it('leaves the send-backs open when the submit is refused', async () => {
    splitInReview()
    await send(as.head, { items: [{ itemId: PI1, note: 'for Ali' }] })
    tables.Audit_Result = tables.Audit_Result.filter((r) => r.itemId !== PI1)
    const res = await request(app).post(`/api/projects/${P}/submit`).set('Authorization', as.aud)
    expect(res.status).not.toBe(200)
    expect(tables.Item_Send_Back[0].answeredAt ?? null).toBeNull()
  })
})

describe('a settled flag reaches the auditor who flagged it', () => {
  const resolve = (itemId: string, status: string, notes = '') => request(app).post(`/api/projects/${P}/results/${itemId}/resolve`).set('Authorization', as.head).send({ status, notes })

  it('tells the auditor who flagged the question, and nobody else', async () => {
    splitInReview()
    tables.Audit_Result.push(answer(P, PI1, U.aud2, 'compliant'))
    const res = await resolve(PI1, 'partially', 'Only the sign-up page checks age.')
    expect(res.status).toBe(200)
    expect(notices('flag_answered').map((n) => [n.userId, n.body])).toEqual([[U.aud, 'Final answer: Partially. Note: Only the sign-up page checks age.']])
  })

  it('tells nobody when nobody flagged the question', async () => {
    splitInReview()
    expect((await resolve(PI2, 'compliant')).status).toBe(200)
    expect(notices('flag_answered')).toHaveLength(0)
  })

  it('still settles the question when the notice fails', async () => {
    splitInReview()
    tables.User = tables.User.filter((u) => u.userId !== U.aud)
    expect((await resolve(PI1, 'compliant')).status).toBe(200)
    expect(tables.Checklist_Resolution.map((r) => r.itemId)).toEqual([PI1])
  })

  it('lets an auditor of a split audit read the final answers of their own questions, and the head auditor all', async () => {
    splitInReview()
    await resolve(PI1, 'partially', 'for Ali')
    await resolve(PI2, 'compliant', 'for Bea')
    const read = (who: string) => request(app).get(`/api/projects/${P}/resolutions`).set('Authorization', who)
    expect((await read(as.head)).body.map((r: { itemId: string }) => r.itemId).sort()).toEqual([PI1, PI2].sort())
    expect((await read(as.aud)).body.map((r: { itemId: string; notes: string }) => [r.itemId, r.notes])).toEqual([[PI1, 'for Ali']])
    expect((await read(as.aud2)).body.map((r: { itemId: string }) => r.itemId)).toEqual([PI2])
  })

  it('still gives every final answer to an auditor of an audit where everyone answers everything', async () => {
    Object.assign(project(), { submissionStatus: 'pending_review' })
    tables.Audit_Result.push(answer(P, PI1, U.aud, 'needs_review'), answer(P, PI2, U.aud, 'compliant'))
    await resolve(PI1, 'compliant')
    await resolve(PI2, 'compliant')
    const res = await request(app).get(`/api/projects/${P}/resolutions`).set('Authorization', as.aud2)
    expect(res.body.map((r: { itemId: string }) => r.itemId).sort()).toEqual([PI1, PI2].sort())
  })
})
