import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOUCHED_ACCOUNT } from '../../../../src/features/evidence/appRoutes.js'
import { P1, USERS, makeWorld, type World } from '../../../../src/features/evidence/routesTestKit.js'

const ACCOUNT = { label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen15@example.com', password: 'Teen-Pass-111', handles: ['@teen15'] }

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

const auth = (world: World) => world.auth(USERS.auditor)
const add = (world: World, body: object) => request(world.app).post(`/api/projects/${P1}/test-accounts`).set(auth(world)).send(body)
const patch = (world: World, id: string, body: object) =>
  request(world.app).patch(`/api/projects/${P1}/test-accounts/${id}`).set(auth(world)).send(body)

async function newWorld(): Promise<World> {
  const world = makeWorld()
  await world.appRepo.saveAppSource(P1, { appUrl: 'https://example.com/', loginDomains: [] }, USERS.auditor.userId)
  return world
}

/** A fake change SafetyAudit made on `accountId` in a fake run, put back or not. */
async function recordChange(world: World, accountId: string, restored: boolean): Promise<void> {
  const run = await world.repo.createRun({ projectId: P1, startedBy: 'u-aud', scope: 'all', source: 'app', checkedItemIds: ['item-1'] })
  const change = await world.appRepo.addChange({
    runId: run.id, itemId: 'item-1', accountId, accountLabel: 'x', pageUrl: 'https://example.com/settings',
    role: 'switch', control: 'Private account', before: 'off', after: 'on', saveControl: null,
  })
  if (restored) await world.appRepo.updateChange(change.id, { restored: true, restoreDetail: 'Put back.' })
}

describe('C1: an account can be marked untouched', () => {
  it('is not untouched by default', async () => {
    const res = await add(await newWorld(), ACCOUNT)
    expect(res.status).toBe(201)
    expect(res.body.account.untouched).toBe(false)
  })

  it('is untouched when created ticked', async () => {
    const res = await add(await newWorld(), { ...ACCOUNT, untouched: true })
    expect(res.body.account.untouched).toBe(true)
  })

  it('rejects a value that is not yes or no', async () => {
    const world = await newWorld()
    expect((await add(world, { ...ACCOUNT, untouched: 'maybe' })).status).toBe(400)
    expect((await add(world, { ...ACCOUNT, untouched: 1 })).status).toBe(400)
  })

  it('keeps untouched through an edit of another field', async () => {
    const world = await newWorld()
    const id = (await add(world, { ...ACCOUNT, untouched: true })).body.account.id
    const res = await patch(world, id, { label: 'Teen B' })
    expect(res.status).toBe(200)
    expect(res.body.account.untouched).toBe(true)
  })
})

describe('C3: untouched is refused once SafetyAudit changed the account', () => {
  it('refuses after a change that was put back', async () => {
    const world = await newWorld()
    const id = (await add(world, ACCOUNT)).body.account.id
    await recordChange(world, id, true)
    const res = await patch(world, id, { untouched: true })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: TOUCHED_ACCOUNT })
    expect(TOUCHED_ACCOUNT).toMatch(/can't be marked untouched/)
    expect(TOUCHED_ACCOUNT).toMatch(/new account/)
  })

  it('refuses after a change that was never put back', async () => {
    const world = await newWorld()
    const id = (await add(world, ACCOUNT)).body.account.id
    await recordChange(world, id, false)
    expect((await patch(world, id, { untouched: true })).status).toBe(409)
  })

  it('allows it with no recorded changes', async () => {
    const world = await newWorld()
    const id = (await add(world, ACCOUNT)).body.account.id
    const res = await patch(world, id, { untouched: true })
    expect(res.status).toBe(200)
    expect(res.body.account.untouched).toBe(true)
  })

  it('always allows unticking', async () => {
    const world = await newWorld()
    const id = (await add(world, { ...ACCOUNT, untouched: true })).body.account.id
    await recordChange(world, id, false)
    const res = await patch(world, id, { untouched: false })
    expect(res.status).toBe(200)
    expect(res.body.account.untouched).toBe(false)
  })

  it("does not count another account's changes", async () => {
    const world = await newWorld()
    const id = (await add(world, ACCOUNT)).body.account.id
    const other = (await add(world, { ...ACCOUNT, label: 'Adult 30', ageGroup: 'adult', age: 30 })).body.account.id
    await recordChange(world, other, true)
    expect((await patch(world, id, { untouched: true })).status).toBe(200)
  })
})
