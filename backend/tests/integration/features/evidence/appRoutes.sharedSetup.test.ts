import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeWorld, P1, P3, USERS, type World } from '../../../../src/features/evidence/routesTestKit.js'

/**
 * One set of test accounts for every project of a head auditor on an app, over the server's real addresses. P1 holds the
 * accounts; P3 is a later project of the same head auditor, with an auditor who can't open P1. Nothing here opens a browser.
 */
const LOGIN = 'teen.login@example.test'
const APP_URL = 'https://example.com/start'
const RUN_ACTIVE = "A check is running on this project. Try again once it's finished."
const IN_USE_ELSEWHERE = "A check on another project is using the test accounts. Try again once it's finished."
const PROJECT_BUSY = 'Something else is starting on this project. Try again in a moment.'

type Who = keyof typeof USERS

let world: World
let accountId: string

const as = (user: Who) => world.auth(USERS[user])
const at = (project: string, path: string) => `/api/projects/${project}/${path}`
const setup = async (user: Who = 'head', project = P3) => (await request(world.app).get(at(project, 'app-setup')).set(as(user))).body
const saveAddress = (project: string, appUrl: string) => request(world.app).put(at(project, 'app-source')).set(as('head')).send({ appUrl, loginDomains: [] })
const addAccount = (project: string, label = 'Teen 15') =>
  request(world.app).post(at(project, 'test-accounts')).set(as('head')).send({ label, ageGroup: 'under_18', age: 15, loginName: LOGIN, password: 'Teen-Pass-111', handles: ['teen15'] })
const startCheck = (project = P3) => request(world.app).post(at(project, 'app-runs')).set(as('head')).send({ itemIds: ['item-1'] })
/** The four things done to one account, at this project's address. */
const actionsOn = (project: string) => {
  const path = at(project, `test-accounts/${accountId}`)
  return {
    remove: () => request(world.app).delete(path).set(as('head')),
    connect: () => request(world.app).post(`${path}/sign-in`).set(as('head')).send({}),
    check: () => request(world.app).post(`${path}/check`).set(as('head')).send({}),
    edit: () => request(world.app).patch(path).set(as('head')).send({ password: 'New-Pass-222' }),
  }
}
const finish = (runId: string) => world.repo.updateRun(runId, { status: 'completed', finishedAt: new Date().toISOString() })

beforeEach(async () => {
  world = makeWorld()
  await saveAddress(P1, APP_URL)
  accountId = (await addAccount(P1)).body.account.id as string
  await world.appRepo.updateTestAccount(accountId, { connection: 'connected', connectionCheckedAt: '2026-12-26T08:00:00.000Z' })
})

describe('a project whose head auditor connected the app in another one', () => {
  it('shows those accounts and whose they are, without a login name', async () => {
    const body = await setup()
    expect(body.sharedFrom).toEqual({ projectId: P1, title: 'Audit one' })
    expect(body.app.appUrl).toBe(APP_URL)
    expect(body.accounts).toEqual([expect.objectContaining({ id: accountId, label: 'Teen 15', connection: 'connected', loginName: null })])
    expect(JSON.stringify(body)).not.toContain(LOGIN)
  })

  it("does not name the other project to someone who can't open it", async () => {
    const body = await setup('auditorP3')
    expect(body.sharedFrom).toEqual({ projectId: null, title: null })
    expect(body.accounts).toHaveLength(1)
    expect(JSON.stringify(body)).not.toMatch(/Audit one|"p-1"/)
  })

  it('is linked by starting a check, not by looking', async () => {
    await setup()
    expect(await world.appRepo.getAppSource(P3)).toBeNull()
    const started = await startCheck()
    expect(started.status).toBe(202)
    expect(await world.appRepo.listSharingProjects(P1)).toEqual([P3])
    expect((await world.repo.getRun(started.body.run.id))?.projectId).toBe(P3)
  })

  it('shows nothing shared where the accounts are held', async () => {
    const body = await setup('head', P1)
    expect(body.sharedFrom).toBeNull()
    expect(body.accounts[0].loginName).toBe(LOGIN)
  })
})

describe('giving the project accounts of its own', () => {
  it.each([
    ['was linked by a check', async () => void (await finish((await startCheck()).body.run.id))],
    ['only looked at the shared ones', async () => void (await setup())],
  ])('ends the sharing and keeps the app address, when it %s', async (_when, before) => {
    await before()
    expect((await addAccount(P3, 'Own teen')).status).toBe(201)
    const body = await setup()
    expect(body.sharedFrom).toBeNull()
    expect(body.app.appUrl).toBe(APP_URL)
    expect(body.accounts.map((a: { label: string; loginName: string }) => [a.label, a.loginName])).toEqual([['Own teen', LOGIN]])
    expect(await world.appRepo.listSharingProjects(P1)).toEqual([])
  })

  it('leaves an app address saved for this project as it is', async () => {
    await saveAddress(P3, 'https://www.example.com/own')
    await addAccount(P3, 'Own teen')
    expect((await setup()).app.appUrl).toBe('https://www.example.com/own')
  })

  it('waits while a check of this project uses the shared ones, and so does another app address', async () => {
    const runId = (await startCheck()).body.run.id as string
    for (const refused of [await addAccount(P3, 'Own teen'), await saveAddress(P3, 'https://www.example.com/own')]) {
      expect([refused.status, refused.body.error]).toEqual([409, RUN_ACTIVE])
    }
    expect(await world.appRepo.listSharingProjects(P1)).toEqual([P3])
    await finish(runId)
    expect((await saveAddress(P3, 'https://www.example.com/own')).status).toBe(200)
    expect((await addAccount(P3, 'Own teen')).status).toBe(201)
  })
})

describe('while a check is starting on the project', () => {
  it('neither project changes the accounts: the check would start with other ones than it looked at', async () => {
    let goOn!: () => void
    const held = new Promise<void>((resolve) => {
      goOn = resolve
    })
    const status = vi.spyOn(world.audit, 'getSubmissionStatus').mockImplementation(async () => {
      await held
      return 'not_submitted'
    })
    const starting = startCheck().then((res) => res)
    await vi.waitFor(() => expect(status).toHaveBeenCalled())
    const others = [await addAccount(P3, 'Own teen'), await saveAddress(P3, 'https://www.example.com/own'), await actionsOn(P1).remove(), await actionsOn(P1).connect()]
    expect(others.map((res) => [res.status, res.body.error])).toEqual(others.map(() => [409, PROJECT_BUSY]))
    goOn()
    expect((await starting).status).toBe(202)
    expect(await world.appRepo.listSharingProjects(P1)).toEqual([P3])
  })
})

describe('the project holding the accounts', () => {
  it("leaves one alone that another project's check uses, until that is finished", async () => {
    const runId = (await startCheck()).body.run.id as string
    for (const act of Object.values(actionsOn(P1))) {
      const refused = await act()
      expect([refused.status, refused.body.error]).toEqual([409, IN_USE_ELSEWHERE])
    }
    expect(await world.appRepo.getTestAccount(accountId)).toMatchObject({ connection: 'connected' })
    await finish(runId)
    expect((await actionsOn(P1).remove()).status).toBe(204)
  })

  it('may change or remove it while the other project only checks public pages', async () => {
    await finish((await startCheck()).body.run.id)
    await world.repo.createRun({ projectId: P3, startedBy: USERS.head.userId, scope: 'all' })
    expect((await actionsOn(P1).edit()).status).toBe(200)
    expect((await actionsOn(P1).remove()).status).toBe(204)
  })

  it('is the only place where it is edited, connected, checked or removed', async () => {
    await finish((await startCheck()).body.run.id)
    for (const act of Object.values(actionsOn(P3))) expect((await act()).status).toBe(404)
    expect(await world.appRepo.getTestAccount(accountId)).not.toBeNull()
  })
})
