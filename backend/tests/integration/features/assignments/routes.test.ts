import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { failNext, resetTables, tables } from '../../../helpers/fakeSupabase.js'
import { answer, coreWorld, LI1, LOCKED, P, PG, PI1, PI2, U } from '../../../fixtures/coreWorld.js'
import { categoryOf, divide, holdersOf, installSaveWork, PI3, submitters, workWorld } from '../../../helpers/memoryWork.js'
import { loadCoreServer, quietConsole } from '../../../helpers/coreServer.js'

vi.mock('dotenv/config', () => ({}))
vi.mock('dotenv', () => ({ default: { config: () => ({}) }, config: () => ({}) }))
vi.mock('../../../../src/config/supabase.js', async () => ({ supabase: (await import('../../../helpers/fakeSupabase.js')).supabase }))

const { app, bearer } = await loadCoreServer()
const as = {
  head: bearer(U.head, 'head_auditor'),
  headOther: bearer(U.headOther, 'head_auditor'),
  aud: bearer(U.aud, 'auditor'),
  outsider: bearer(U.outsider, 'auditor'),
}

const gives = (userId: string, ...itemIds: string[]) => itemIds.map((itemId) => ({ itemId, userId }))
const ALL_ALI = gives(U.aud, PI1, PI2, PI3)
const body = (over: object = {}) => ({ revision: 0, assignments: ALL_ALI, off: [], on: [], ...over })
const read = (who: string, projectId = P) => request(app).get(`/api/projects/${projectId}/work`).set('Authorization', who)
const save = (who: string, sent: object, projectId = P) => request(app).put(`/api/projects/${projectId}/work`).set('Authorization', who).send(sent)
const preview = (who: string, sent: object) => request(app).post(`/api/projects/${P}/work/preview`).set('Authorization', who).send(sent)

beforeEach(() => {
  resetTables(workWorld())
  installSaveWork()
  quietConsole()
})
afterEach(() => vi.restoreAllMocks())

describe('GET /api/projects/:id/work', () => {
  it('gives the head auditor every item, also those that are off, and changes nothing', async () => {
    tables.Checklist_Item.find((i) => i.itemId === PI2)!.category = '__deactivated__Privacy'
    const before = structuredClone(tables)
    const res = await read(as.head)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ available: true, divided: false, revision: 0, assignments: [], submittedBy: [] })
    expect(res.body.items.map((i: any) => [i.itemId, i.category, i.on])).toEqual([[PI1, 'Age', true], [PI3, 'Age', true], [PI2, 'Privacy', false]])
    expect(res.body.items[0]).toMatchObject({ guidelineId: PG, text: 'Age checks stop under-13 sign-ups' })
    expect(tables).toMatchObject(before)
  })

  it('gives an auditor only what is theirs', async () => {
    divide({ [U.aud]: [PI1, PI2], [U.aud2]: [PI2, PI3] }, [U.aud])
    const res = await read(as.aud)
    expect(res.body).toEqual({ available: true, divided: true, myItemCount: 2, mySubmittedAt: '2027-01-02T00:00:00Z', sharedItemIds: [PI2], waitingFor: [U.aud2], unassigned: 0 })
  })

  it("doesn't count an auditor's item that is off", async () => {
    divide({ [U.aud]: [PI1, PI2] })
    tables.Checklist_Item.find((i) => i.itemId === PI2)!.category = '__deactivated__Privacy'
    expect((await read(as.aud)).body).toMatchObject({ myItemCount: 1, mySubmittedAt: null })
  })

  it('says the feature is not there on a database without migration 022', async () => {
    resetTables(coreWorld())
    expect((await read(as.head)).body).toEqual({ available: false })
    resetTables(workWorld())
    failNext('Audit_Project', 'any', { code: 'x', message: 'down' })
    expect((await read(as.head)).status).toBe(500)
  })

  it('refuses a stranger, another head auditor and a signed-out caller', async () => {
    expect((await read(as.outsider)).status).toBe(403)
    expect((await read(as.headOther)).status).toBe(403)
    expect((await request(app).get(`/api/projects/${P}/work`)).status).toBe(401)
  })
})

describe('PUT /api/projects/:id/work', () => {
  it('divides the project on the first save', async () => {
    const res = await save(as.head, body())
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ divided: true, revision: 1, assignments: ALL_ALI })
    expect(tables.Audit_Project.find((p) => p.projectId === P)).toMatchObject({ workDivided: true, workRevision: 1 })
  })

  it.each([['an auditor', 'aud'], ['a stranger', 'outsider'], ['another head auditor', 'headOther']] as const)('refuses %s, also a preview', async (_who, key) => {
    expect((await save(as[key], body())).status).toBe(403)
    expect((await preview(as[key], body())).status).toBe(403)
    expect(tables.Item_Assignment).toEqual([])
  })

  it('refuses a save from an old page, and writes nothing', async () => {
    divide({ [U.aud2]: [PI1] })
    const res = await save(as.head, body())
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('Someone changed the work meanwhile. Reload to see it.')
    expect(holdersOf(PI1)).toEqual([U.aud2])
  })

  it.each(['pending_review', 'approved'])('refuses while the project is %s', async (submissionStatus) => {
    tables.Audit_Project.find((p) => p.projectId === P)!.submissionStatus = submissionStatus
    const res = await save(as.head, body())
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('This audit is waiting for review or approved, so its work can\'t be changed.')
  })

  it.each([
    ['no body', {}, 'The list of who does what is missing or not valid.'],
    ['an id that is not one', body({ assignments: [{ itemId: 'x', userId: U.aud }] }), 'The list of who does what is missing or not valid.'],
    ['an item switched on and off', body({ on: [PI1], off: [PI1] }), 'An item can\'t be switched on and off at once.'],
    ['an item of another project', body({ assignments: gives(U.aud, LI1) }), 'One of these items is not in this project.'],
    ['switching off an item of another project', body({ off: [LI1] }), 'One of these items is not in this project.'],
    ['someone who is not on the project', body({ assignments: gives(U.outsider, PI1) }), 'One of these people is not an auditor on this project.'],
  ])('refuses %s', async (_what, sent, error) => {
    for (const res of [await save(as.head, sent), await preview(as.head, sent)]) {
      expect(res.status).toBe(400)
      expect(res.body.error).toBe(error)
    }
    expect(tables.Item_Assignment).toEqual([])
  })

  it('refuses to give work to the head auditor, who is a member of their own project', async () => {
    tables.Project_Member.push({ projectId: P, userId: U.head })
    const res = await save(as.head, body({ assignments: gives(U.head, PI1) }))
    expect(res.status).toBe(400)
    expect(tables.Item_Assignment).toEqual([])
  })

  it('switches one item off and on again, and its answer comes back', async () => {
    tables.Audit_Result = [answer(P, PI1, U.aud, 'compliant')]
    await save(as.head, body({ off: [PI1] }))
    expect(categoryOf(PI1)).toBe('__deactivated__Age')
    expect(categoryOf(PI3)).toBe('Age')
    await save(as.head, body({ revision: 1, on: [PI1] }))
    expect(categoryOf(PI1)).toBe('Age')
    expect(tables.Audit_Result).toHaveLength(1)
  })

  it('works out the effects itself: reopens a part with a gap and asks for a second look', async () => {
    tables.Audit_Result = [answer(P, PI1, U.aud, 'compliant')]
    tables.Checklist_Resolution = [{ projectId: P, itemId: PI1, resolvedStatus: 'compliant', lookAgain: false }]
    divide({ [U.aud]: [PI1] }, [U.aud])
    await save(as.head, { revision: 1, assignments: [...gives(U.aud, PI1, PI2), ...gives(U.aud2, PI1)], off: [], on: [] })
    expect(submitters()).toEqual([])
    expect(tables.Checklist_Resolution[0].lookAgain).toBe(true)
  })

  it('says the feature is not there on a database without migration 022', async () => {
    resetTables(coreWorld())
    const res = await save(as.head, body())
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('Assigning work is not available on this server yet.')
  })
})

describe('POST /api/projects/:id/work/preview', () => {
  it('lists the effects and writes nothing', async () => {
    tables.Audit_Result = [answer(P, PI1, U.aud2, 'compliant')]
    const before = structuredClone(tables)
    const res = await preview(as.head, body({ assignments: gives(U.aud, PI1, PI2) }))
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ stopCounting: gives(U.aud2, PI1), countAgain: [], reopen: [], lookAgain: [], unassigned: [PI3] })
    expect(tables).toMatchObject(before)
  })

  it('refuses an old page too', async () => {
    expect((await preview(as.head, body({ revision: 7 }))).status).toBe(409)
  })
})

describe('PUT /api/projects/:id/work/items/:itemId', () => {
  const turn = (who: string, sent: object, itemId = PI1, projectId = P) => request(app).put(`/api/projects/${projectId}/work/items/${itemId}`).set('Authorization', who).send(sent)

  it('turns one item off and on again, without dividing the project', async () => {
    tables.Audit_Result = [answer(P, PI1, U.aud, 'compliant')]
    expect((await turn(as.head, { on: false })).status).toBe(200)
    expect([categoryOf(PI1), categoryOf(PI3)]).toEqual(['__deactivated__Age', 'Age'])
    // Twice changes nothing more.
    await turn(as.head, { on: false })
    expect(categoryOf(PI1)).toBe('__deactivated__Age')
    await turn(as.head, { on: true })
    expect(categoryOf(PI1)).toBe('Age')
    expect(tables.Audit_Result).toHaveLength(1)
    expect(tables.Audit_Project.find((p) => p.projectId === P)!.workDivided).toBe(false)
  })

  it('keeps who does the item, and opens their submitted part when it comes back unanswered', async () => {
    tables.Audit_Result = [answer(P, PI3, U.aud, 'compliant')]
    divide({ [U.aud]: [PI1, PI3], [U.aud2]: [PI2] }, [U.aud])
    await turn(as.head, { on: false })
    expect(submitters()).toEqual([U.aud])
    await turn(as.head, { on: true })
    expect(holdersOf(PI1)).toEqual([U.aud])
    expect(submitters()).toEqual([])
  })

  it.each([
    ['an auditor', as.aud, 403],
    ['the head auditor of another project', as.headOther, 403],
  ])('refuses %s', async (_who, who, status) => {
    expect((await turn(who, { on: false })).status).toBe(status)
    expect(categoryOf(PI1)).toBe('Age')
  })

  it.each(['pending_review', 'approved'])('refuses while the project is %s', async (submissionStatus) => {
    tables.Audit_Project.find((p) => p.projectId === P)!.submissionStatus = submissionStatus
    expect((await turn(as.head, { on: false })).status).toBe(409)
    expect(categoryOf(PI1)).toBe('Age')
  })

  it('refuses an item of another project, an id that is not one, and a switch that is not on or off', async () => {
    for (const res of [await turn(as.head, { on: false }, LI1), await turn(as.head, { on: false }, 'x'), await turn(as.head, { on: 'no' })]) expect(res.status).toBe(400)
  })
})

describe('changes of the checklist in a divided project', () => {
  const addItem = (category: string) => request(app).post(`/api/projects/${P}/checklist/items`).set('Authorization', as.head)
    .send({ category, text: 'A new one', severity: 'major', guidelineId: PG })
  const toggle = (enabled: boolean) => request(app).post(`/api/projects/${P}/checklist/categories/toggle`).set('Authorization', as.head).send({ category: 'Age', guidelineId: PG, enabled })
  const revision = () => tables.Audit_Project.find((p) => p.projectId === P)!.workRevision

  it('gives a new item to who does the whole section, and reopens their part', async () => {
    divide({ [U.aud]: [PI1, PI3], [U.aud2]: [PI1, PI2] }, [U.aud, U.aud2])
    const { itemId } = (await addItem('Age')).body
    expect(holdersOf(itemId)).toEqual([U.aud])
    expect(submitters()).toEqual([U.aud2])
    expect(revision()).toBe(2)
  })

  it('gives a new item to nobody when its section is new', async () => {
    divide({ [U.aud]: [PI1, PI3] })
    expect(holdersOf((await addItem('Brand new')).body.itemId)).toEqual([])
  })

  it('assigns nothing in an undivided project', async () => {
    await addItem('Age')
    expect(tables.Item_Assignment).toEqual([])
    expect(revision()).toBe(0)
  })

  it('keeps who does a section that is switched off and on, and reopens a part that has a gap then', async () => {
    divide({ [U.aud]: [PI1, PI3], [U.aud2]: [PI2] }, [U.aud])
    tables.Audit_Result = [answer(P, PI2, U.aud2, 'compliant')]
    await toggle(false)
    expect(submitters()).toEqual([U.aud])
    await toggle(true)
    expect(holdersOf(PI1)).toEqual([U.aud])
    expect(submitters()).toEqual([])
  })

  it('moves the project to review when the last section without an auditor is switched off', async () => {
    divide({ [U.aud2]: [PI2] }, [U.aud2])
    tables.Audit_Result = [answer(P, PI2, U.aud2, 'compliant')]
    await toggle(false)
    expect(tables.Audit_Project.find((p) => p.projectId === P)!.submissionStatus).toBe('pending_review')
  })

  it('assigns nothing to a new auditor', async () => {
    divide({ [U.aud]: [PI1] })
    await request(app).post(`/api/projects/${P}/members/add`).set('Authorization', as.head).send({ userId: U.outsider })
    expect(tables.Item_Assignment).toHaveLength(1)
  })
})

describe('removing an auditor', () => {
  const remove = (projectId: string, userId: string) => request(app).delete(`/api/projects/${projectId}/members/${userId}`).set('Authorization', as.head)
  const sync = (projectId: string, userIds: string[]) => request(app).post(`/api/projects/${projectId}/members`).set('Authorization', as.head).send({ userIds })
  const isMember = (projectId: string, userId: string) => tables.Project_Member.some((m) => m.projectId === projectId && m.userId === userId)

  it.each(['pending_review', 'approved'])('is refused while the project is %s, one at a time and through the list', async (submissionStatus) => {
    tables.Audit_Project.find((p) => p.projectId === LOCKED)!.submissionStatus = submissionStatus
    const one = await remove(LOCKED, U.aud)
    expect(one.status).toBe(409)
    expect(one.body.error).toBe("This audit is waiting for review or approved, so its auditors can't be removed.")
    expect((await sync(LOCKED, [])).status).toBe(403)
    expect(isMember(LOCKED, U.aud)).toBe(true)
  })

  it.each([
    ['one at a time', () => remove(P, U.aud)],
    ['through the list', () => sync(P, [U.aud2])],
  ])('%s takes their items and part, and keeps their answers', async (_how, act) => {
    divide({ [U.aud]: [PI1], [U.aud2]: [PI2] }, [U.aud, U.aud2])
    tables.Audit_Result = [answer(P, PI1, U.aud, 'compliant'), answer(P, PI2, U.aud2, 'compliant')]
    expect((await act()).status).toBe(200)
    expect(isMember(P, U.aud)).toBe(false)
    expect(holdersOf(PI1)).toEqual([])
    expect(submitters()).toEqual([U.aud2])
    expect(tables.Audit_Result).toHaveLength(2)
  })

  it('works as before on a database without migration 022', async () => {
    resetTables(coreWorld())
    expect((await remove(P, U.aud)).status).toBe(200)
    expect(isMember(P, U.aud)).toBe(false)
  })
})
