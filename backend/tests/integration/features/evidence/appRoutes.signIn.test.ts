import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { P1, USERS, makeWorld, type World } from '../../../../src/features/evidence/routesTestKit.js'

/** A saved sign-in belongs to the login it was made with: a new password or login name clears it; other edits keep it. */
const ACCOUNT = { label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen15@example.com', password: 'Teen-Pass-111', handles: ['@teen15'] }
const BLOB = 'v1.fake-sealed-sign-in'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

const auth = (world: World) => world.auth(USERS.auditor)
const base = `/api/projects/${P1}/test-accounts`
const add = (world: World) => request(world.app).post(base).set(auth(world)).send(ACCOUNT)
const patch = (world: World, id: string, body: object) => request(world.app).patch(`${base}/${id}`).set(auth(world)).send(body)

/** A fresh in-memory world with one account that has a saved sign-in. */
async function accountWithSignIn(): Promise<{ world: World; id: string }> {
  const world = makeWorld()
  await world.appRepo.saveAppSource(P1, { appUrl: 'https://example.com/', loginDomains: [] }, USERS.auditor.userId)
  const id = (await add(world)).body.account.id as string
  await world.appRepo.setSavedSignIn(id, BLOB)
  return { world, id }
}

describe('editing an account and its saved sign-in', () => {
  it('clears it when the password changes', async () => {
    const { world, id } = await accountWithSignIn()
    expect((await patch(world, id, { password: 'New-Pass-222' })).status).toBe(200)
    expect(await world.appRepo.getSavedSignIn(id)).toBeNull()
  })

  it('clears it when the login name changes, even with no new password', async () => {
    const { world, id } = await accountWithSignIn()
    expect((await patch(world, id, { loginName: 'other15@example.com' })).status).toBe(200)
    expect(await world.appRepo.getSavedSignIn(id)).toBeNull()
  })

  it('keeps it when only the label changes', async () => {
    const { world, id } = await accountWithSignIn()
    expect((await patch(world, id, { label: 'Teen B' })).status).toBe(200)
    expect(await world.appRepo.getSavedSignIn(id)).toBe(BLOB)
  })

  it('keeps it when only the age changes', async () => {
    const { world, id } = await accountWithSignIn()
    expect((await patch(world, id, { age: 14 })).status).toBe(200)
    expect(await world.appRepo.getSavedSignIn(id)).toBe(BLOB)
  })

  it('keeps it when the login name is sent unchanged', async () => {
    const { world, id } = await accountWithSignIn()
    expect((await patch(world, id, { loginName: ACCOUNT.loginName })).status).toBe(200)
    expect(await world.appRepo.getSavedSignIn(id)).toBe(BLOB)
  })

  it('keeps it when an edit is refused', async () => {
    const { world, id } = await accountWithSignIn()
    expect((await patch(world, id, { password: 'New-Pass-222', age: 30 })).status).toBe(400)
    expect(await world.appRepo.getSavedSignIn(id)).toBe(BLOB)
  })

  it('changes nothing when the saved sign-in cannot be cleared', async () => {
    const { world, id } = await accountWithSignIn()
    vi.spyOn(world.appRepo, 'setSavedSignIn').mockRejectedValue(new Error('store down'))
    const res = await patch(world, id, { loginName: 'other15@example.com' })
    expect(res.status).toBeGreaterThanOrEqual(500)
    const [account] = await world.appRepo.listTestAccounts(P1)
    expect(account.loginName).toBe(ACCOUNT.loginName)
  })

  it('never shows it in any account answer', async () => {
    const { world, id } = await accountWithSignIn()
    const answers = [
      await request(world.app).get(`/api/projects/${P1}/app-setup`).set(auth(world)),
      await patch(world, id, { label: 'Teen C' }),
    ]
    for (const res of answers) {
      expect(res.status).toBe(200)
      const text = JSON.stringify(res.body)
      expect(text).not.toContain(BLOB)
      // Only whether one is saved may show, as a plain true or false.
      expect(text.replace(/"hasSavedSignIn":(true|false)/g, '')).not.toMatch(/signIn/i)
    }
  })
})
