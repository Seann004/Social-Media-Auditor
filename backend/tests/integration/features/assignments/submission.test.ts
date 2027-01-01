import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { afterNext, failNext, resetTables, tables } from '../../../helpers/fakeSupabase.js'
import { answer, P, PI1, PI2, U } from '../../../fixtures/coreWorld.js'
import { fillIn } from '../../../fixtures/filledAnswers.js'
import { divide, installSaveWork, PI3, submitters, workWorld } from '../../../helpers/memoryWork.js'
import { loadCoreServer, quietConsole } from '../../../helpers/coreServer.js'

vi.mock('dotenv/config', () => ({}))
vi.mock('dotenv', () => ({ default: { config: () => ({}) }, config: () => ({}) }))
vi.mock('../../../../src/config/supabase.js', async () => ({ supabase: (await import('../../../helpers/fakeSupabase.js')).supabase }))

const { app, bearer } = await loadCoreServer()
const as = { head: bearer(U.head, 'head_auditor'), ali: bearer(U.aud, 'auditor'), mei: bearer(U.aud2, 'auditor') }
const post = (who: string, path: string, body: object = {}) => request(app).post(`/api/projects/${P}/${path}`).set('Authorization', who).send(body)
const submit = (who: string) => post(who, 'submit')
const project = () => tables.Audit_Project.find((p) => p.projectId === P)!
const status = () => project().submissionStatus
const gave = (userId: string, result: string, ...itemIds: string[]) => void tables.Audit_Result.push(...itemIds.map((i) => answer(P, i, userId, result)))
const inReview = () => void Object.assign(project(), { submissionStatus: 'pending_review', projectStatus: 'under_review' })

beforeEach(() => {
  resetTables(workWorld())
  installSaveWork()
  quietConsole()
})
afterEach(() => vi.restoreAllMocks())

/** Ali does PI1 and PI3, Mei does PI2, and both have answered. */
function twoParts(submittedBy: string[] = []): void {
  divide({ [U.aud]: [PI1, PI3], [U.aud2]: [PI2] }, submittedBy)
  gave(U.aud, 'compliant', PI1, PI3)
  gave(U.aud2, 'compliant', PI2)
}

describe('submitting a part', () => {
  it('is refused with an item unanswered', async () => {
    divide({ [U.aud]: [PI1, PI3], [U.aud2]: [PI2] })
    gave(U.aud, 'compliant', PI1)
    const res = await submit(as.ali)
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('Answer every item assigned to you before you submit.')
    expect(submitters()).toEqual([])
  })

  it('is refused while an old answer of the AI was not kept or changed', async () => {
    divide({ [U.aud]: [PI1] })
    fillIn(PI1)
    expect((await submit(as.ali)).status).toBe(409)
    expect(submitters()).toEqual([])
  })

  it('is refused for someone without items', async () => {
    divide({ [U.aud]: [PI1, PI2, PI3] })
    const res = await submit(as.mei)
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('Nothing is assigned to you in this project.')
  })

  it('leaves out items that are off', async () => {
    divide({ [U.aud]: [PI1, PI2], [U.aud2]: [PI3] })
    tables.Checklist_Item.find((i) => i.itemId === PI2)!.category = '__deactivated__Privacy'
    gave(U.aud, 'compliant', PI1)
    expect((await submit(as.ali)).status).toBe(200)
  })

  it('that is not the last keeps the project open and says who is missing', async () => {
    twoParts()
    const res = await submit(as.ali)
    expect(res.body).toEqual({ success: true, movedToReview: false, waitingFor: [U.aud2], unassigned: 0 })
    expect(submitters()).toEqual([U.aud])
    expect(status()).toBe('not_submitted')
  })

  it('that is the last moves the project to review, with a flagged item and a disagreement', async () => {
    divide({ [U.aud]: [PI1, PI2, PI3], [U.aud2]: [PI1] }, [U.aud2])
    gave(U.aud2, 'non_compliant', PI1)
    gave(U.aud, 'compliant', PI1, PI2)
    gave(U.aud, 'needs_review', PI3)
    expect((await submit(as.ali)).body).toEqual({ success: true, movedToReview: true, waitingFor: [], unassigned: 0 })
    expect(project()).toMatchObject({ submissionStatus: 'pending_review', projectStatus: 'under_review' })
    expect(tables.Audit_Report).toEqual([expect.objectContaining({ projectId: P, userId: U.head })])
  })

  it('that is the last waits while nobody has an item, and says so', async () => {
    divide({ [U.aud]: [PI1, PI3] })
    gave(U.aud, 'compliant', PI1, PI3)
    expect((await submit(as.ali)).body).toMatchObject({ movedToReview: false, waitingFor: [], unassigned: 1 })
    expect(status()).toBe('not_submitted')
  })

  it('twice changes nothing the second time', async () => {
    twoParts([U.aud])
    const before = structuredClone(tables.Auditor_Submission)
    expect((await submit(as.ali)).status).toBe(200)
    expect(tables.Auditor_Submission).toEqual(before)
  })

  it('is refused once the project waits for review', async () => {
    twoParts([U.aud, U.aud2])
    inReview()
    const res = await submit(as.ali)
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('This audit has already been submitted for review.')
  })

  it('by both auditors at the same moment moves the project to review once', async () => {
    twoParts()
    const [a, b] = await Promise.all([submit(as.ali), submit(as.mei)])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(status()).toBe('pending_review')
    expect(tables.Audit_Report).toHaveLength(1)
  })

  it('opens again when an item was given to them at that very moment', async () => {
    twoParts([U.aud2])
    afterNext('Auditor_Submission', 'upsert', () => void tables.Item_Assignment.push({ projectId: P, itemId: PI2, userId: U.aud }))
    expect((await submit(as.ali)).status).toBe(409)
    expect(submitters()).toEqual([U.aud2])
    expect(status()).toBe('not_submitted')
  })

  it('does not move a project whose work changed at that very moment', async () => {
    twoParts([U.aud2])
    // Between the second look at the items, after the part was stored, and the move.
    afterNext('Checklist_Item', 'select', () => afterNext('Checklist_Item', 'select', () => void (project().workRevision += 1)))
    expect((await submit(as.ali)).status).toBe(200)
    expect(status()).toBe('not_submitted')
  })

  it('still counts when only the report could not be written', async () => {
    twoParts([U.aud2])
    failNext('Audit_Report', 'upsert')
    expect((await submit(as.ali)).body.movedToReview).toBe(true)
  })

  it('submits for everyone in an undivided project, as before', async () => {
    gave(U.aud, 'compliant', PI1, PI2, PI3)
    expect((await submit(as.mei)).body).toEqual({ success: true })
    expect(status()).toBe('pending_review')
  })
})

describe('what else can complete a project', () => {
  /** Everybody has submitted; nobody has PI3. */
  const waiting = () => {
    divide({ [U.aud]: [PI1], [U.aud2]: [PI2] }, [U.aud, U.aud2])
    gave(U.aud, 'compliant', PI1, PI3)
    gave(U.aud2, 'compliant', PI2)
  }
  const save = (assignments: [string, string][], off: string[] = []) => request(app).put(`/api/projects/${P}/work`).set('Authorization', as.head)
    .send({ revision: 1, assignments: assignments.map(([userId, itemId]) => ({ userId, itemId })), off, on: [] })

  it('giving the last item to someone who has answered it', async () => {
    waiting()
    const res = await save([[U.aud, PI1], [U.aud, PI3], [U.aud2, PI2]])
    expect(res.body.submissionStatus).toBe('pending_review')
    expect(status()).toBe('pending_review')
  })

  it('but not giving it to someone who still has to answer it', async () => {
    waiting()
    await save([[U.aud, PI1], [U.aud2, PI2], [U.aud2, PI3]])
    expect(status()).toBe('not_submitted')
    expect(submitters()).toEqual([U.aud])
  })

  it('switching it off in Assign work', async () => {
    waiting()
    await save([[U.aud, PI1], [U.aud2, PI2]], [PI3])
    expect(status()).toBe('pending_review')
  })

  it('deleting it', async () => {
    waiting()
    const res = await request(app).delete(`/api/checklist/items/${PI3}`).set('Authorization', as.head)
    expect(res.status).toBeLessThan(300)
    expect(status()).toBe('pending_review')
  })

  it('removing the only auditor who was missing, when nothing is left without an auditor', async () => {
    divide({ [U.aud]: [PI1, PI2, PI3], [U.aud2]: [PI2] }, [U.aud])
    gave(U.aud, 'compliant', PI1, PI2, PI3)
    await request(app).delete(`/api/projects/${P}/members/${U.aud2}`).set('Authorization', as.head)
    expect(status()).toBe('pending_review')
  })

  it('is never an empty checklist', async () => {
    divide({})
    tables.Checklist_Item = tables.Checklist_Item.filter((i) => i.checklistId !== 'pcl')
    await request(app).delete(`/api/projects/${P}/members/${U.aud2}`).set('Authorization', as.head)
    expect(status()).toBe('not_submitted')
  })
})

describe('reviewing a divided project', () => {
  const review = (body: object) => post(as.head, 'review', body)
  const ready = () => {
    twoParts([U.aud, U.aud2])
    inReview()
  }

  it('sends one part back: only that one opens', async () => {
    ready()
    expect((await review({ approved: false, remarks: 'Check again', sendBackTo: [U.aud] })).status).toBe(200)
    expect(submitters()).toEqual([U.aud2])
    expect(project()).toMatchObject({ submissionStatus: 'rejected', projectStatus: 'in_progress', submissionRemarks: 'Check again' })
  })

  it('sends every part back when nobody is named', async () => {
    ready()
    await review({ approved: false, remarks: '' })
    expect(submitters()).toEqual([])
  })

  it('refuses to send back to nobody, or to someone without a part', async () => {
    ready()
    for (const sendBackTo of [[], [U.outsider], 'x', [1]]) {
      expect((await review({ approved: false, remarks: '', sendBackTo })).status).toBe(400)
    }
    expect(status()).toBe('pending_review')
    expect(submitters()).toEqual([U.aud, U.aud2])
  })

  it('moves to review again once the part that was sent back is in', async () => {
    ready()
    await review({ approved: false, remarks: '', sendBackTo: [U.aud] })
    expect((await submit(as.ali)).body.movedToReview).toBe(true)
  })

  it('approves when every item has its answer', async () => {
    ready()
    expect((await review({ approved: true, remarks: '' })).status).toBe(200)
    expect(status()).toBe('approved')
  })

  it.each([
    ['unanswered', () => void (tables.Audit_Result = tables.Audit_Result.filter((r) => r.itemId !== PI3))],
    ['flagged', () => void (tables.Audit_Result.find((r) => r.itemId === PI3)!.result = 'needs_review')],
    ['disputed', () => {
      tables.Item_Assignment.push({ projectId: P, itemId: PI1, userId: U.aud2 })
      gave(U.aud2, 'non_compliant', PI1)
    }],
    ['marked to look at again', () => void tables.Checklist_Resolution.push({ projectId: P, itemId: PI1, resolvedStatus: 'compliant', lookAgain: true })],
  ])('refuses to approve with an item %s', async (_what, spoil) => {
    ready()
    spoil()
    const res = await review({ approved: true, remarks: '' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe("This audit can't be approved yet: 1 item still needs an answer or your final answer.")
    expect(status()).toBe('pending_review')
  })

  it('ignores who to send back to in an undivided project', async () => {
    inReview()
    expect((await review({ approved: false, remarks: '', sendBackTo: [] })).status).toBe(200)
    expect(status()).toBe('rejected')
  })
})

describe('what an auditor reads about the others', () => {
  it('names who the project waits for, and how many items nobody has', async () => {
    divide({ [U.aud]: [PI1], [U.aud2]: [PI2] }, [U.aud])
    const { body } = await request(app).get(`/api/projects/${P}/work`).set('Authorization', as.ali)
    expect(body).toMatchObject({ waitingFor: [U.aud2], unassigned: 1 })
  })
})

