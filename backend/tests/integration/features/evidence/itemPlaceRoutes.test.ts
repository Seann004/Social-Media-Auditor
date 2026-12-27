import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { lockReason } from '../../../../src/features/evidence/itemPlace.js'
import type { ItemPlace } from '../../../../src/features/evidence/itemPlaceTypes.js'
import { makeAudit, makeWorld, P1, P3, USERS, type World } from '../../../../src/features/evidence/routesTestKit.js'

const placed = (over: Partial<ItemPlace>): ItemPlace => ({ group: 'look', part: 'privacy', needs: [], measure: 'none', why: 'A setting shows it.', textHash: 'h', ...over })
const base = { guidelineId: 'g-1', category: 'Privacy', name: null, text: 'Q?', helpText: null }
const ITEMS = [
  { ...base, id: 'locked', place: placed({ group: 'documents', part: null }) },
  { ...base, id: 'waiting', place: placed({ needs: ['child'] }) },
  { ...base, id: 'word', place: placed({ group: 'word', part: null }) },
  { ...base, id: 'unsorted', place: null },
]
let world: World
const read = (user: keyof typeof USERS, project = P1) => request(world.app).get(`/api/projects/${project}/item-places`).set(world.auth(USERS[user]))

beforeEach(async () => {
  world = makeWorld({ audit: { ...makeAudit(), listChecklistItems: async () => ITEMS } })
  await world.appRepo.saveAppSource(P1, { appUrl: 'https://example.com/', loginDomains: [] }, null)
})
const addTeen = (connection: 'connected' | 'not_connected') =>
  world.appRepo
    .addTestAccount({ id: 'a1', projectId: P1, label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.login@example.test', handles: [], passwordCiphertext: 'c', createdBy: null })
    .then(() => world.appRepo.updateTestAccount('a1', { connection }))

describe('GET /projects/:id/item-places', () => {
  it('says of each sorted item where it can be checked, why it is locked and what is missing', async () => {
    const { status, body } = await read('head')
    expect(status).toBe(200)
    expect(body.places).toEqual({
      locked: { group: 'documents', part: null, why: 'A setting shows it.', lock: lockReason(ITEMS[0].place), missing: [] },
      waiting: { group: 'look', part: 'privacy', why: 'A setting shows it.', lock: null, missing: ["a teenager's account"] },
      word: { group: 'word', part: null, why: 'A setting shows it.', lock: null, missing: [] },
    })
  })

  it('names nothing any more once the account is connected, also in a project that shares it', async () => {
    await addTeen('not_connected')
    expect((await read('head')).body.places.waiting.missing).toEqual(["a teenager's account that is connected"])
    await world.appRepo.updateTestAccount('a1', { connection: 'connected' })
    expect((await read('head')).body.places.waiting.missing).toEqual([])
    const shared = await read('auditorP3', P3)
    expect(shared.body.places.waiting.missing).toEqual([])
    expect(JSON.stringify(shared.body)).not.toContain('teen.login')
  })

  it('is closed to people without access to the project, and without a sign-in', async () => {
    expect((await read('headP2')).body.places).toBeUndefined()
    expect((await request(world.app).get(`/api/projects/${P1}/item-places`)).status).toBe(401)
  })
})
