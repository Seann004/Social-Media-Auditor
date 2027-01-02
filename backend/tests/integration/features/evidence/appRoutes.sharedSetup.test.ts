import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markOf } from '../../../../src/features/evidence/appCollect.js'
import type { AppSource, TestAccount } from '../../../../src/features/evidence/appTypes.js'
import type { RunPatch } from '../../../../src/features/evidence/repository.js'
import { makeWorld, P1, P3, TEST_SERVER, USERS, type World } from '../../../../src/features/evidence/routesTestKit.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { savePages } from '../../../fixtures/savedScreens.js'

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
const startCheck = (project = P3) => request(world.app).post(at(project, 'app-runs')).set(as(project === P1 ? 'auditor' : 'auditorP3')).send({ itemIds: ['item-1'] })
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

describe('what the set-up says about the saved screens', () => {
  const HOUR = 3_600_000
  /** A saving of the account's screens that walked it, by hand. */
  async function aSaving(project: string, patch: RunPatch = {}, notes: Record<string, string> = {}): Promise<EvidenceRun> {
    const [source, account] = [(await world.appRepo.getAppSource(P1)) as AppSource, (await world.appRepo.getTestAccount(accountId)) as TestAccount]
    const run = await world.repo.createRun({ projectId: project, startedBy: null, scope: 'all', source: 'app', kind: 'collect', server: TEST_SERVER })
    const jobState = { walked: [accountId], walking: null, tries: {}, swept: [], helpLinks: [], helpRead: true, notes, marks: { [accountId]: markOf(account, source) } }
    return world.repo.updateRun(run.id, { status: 'completed', finishedAt: new Date().toISOString(), jobState, ...patch })
  }
  const screensOf = async (project: string) => {
    const { screens, saving, savingProblem } = await setup('head', project)
    return { screens, saving, savingProblem }
  }

  it('is nothing before any were saved', async () => {
    expect(await screensOf(P1)).toEqual({ screens: null, saving: false, savingProblem: null })
  })

  it('is how many there are and from when, once they are saved', async () => {
    const run = await aSaving(P1)
    const [, last] = await savePages(world, run.id, { id: accountId, label: 'Teen 15' }, [{ at: '/settings/privacy' }, { at: '/settings/alerts' }])
    expect(await screensOf(P1)).toEqual({ screens: { count: 2, savedAt: last.createdAt }, saving: false, savingProblem: null })
  })

  it('is that they are being saved, with what is there already, and no old problem', async () => {
    const before = await aSaving(P1, { status: 'partial', error: 'Teen 15: The page asks to prove the visitor is human.' })
    await savePages(world, before.id, { id: accountId, label: 'Teen 15' }, [{ at: '/settings/privacy' }])
    const now = await world.repo.createRun({ projectId: P1, startedBy: null, scope: 'all', source: 'app', kind: 'collect', server: TEST_SERVER })
    expect(await screensOf(P1)).toMatchObject({ screens: { count: 1 }, saving: true, savingProblem: null })
    await world.repo.updateRun(now.id, { status: 'completed', finishedAt: new Date().toISOString() })
    expect(await screensOf(P1)).toMatchObject({ saving: false, savingProblem: null })
  })

  it('is why some are missing, or all: nobody would see it elsewhere', async () => {
    const problem = 'Teen 15: The page asks to prove the visitor is human.'
    await aSaving(P1, { status: 'partial', error: problem }, { [accountId]: problem })
    expect(await screensOf(P1)).toEqual({ screens: null, saving: false, savingProblem: problem })
  })

  it('is not that they are being saved when their server stopped long ago', async () => {
    const lost = await world.repo.createRun({ projectId: P1, startedBy: null, scope: 'all', source: 'app', kind: 'collect', server: 'railway:gone' })
    await world.repo.updateRun(lost.id, { status: 'capturing', lastSeenAt: new Date(Date.now() - HOUR).toISOString() })
    expect(await screensOf(P1)).toEqual({ screens: null, saving: false, savingProblem: "Saving the app's screens was cut off: its server stopped." })
  })

  it("is the same for a project that shares the accounts, until it saved screens itself", async () => {
    const run = await aSaving(P1)
    await savePages(world, run.id, { id: accountId, label: 'Teen 15' }, [{ at: '/settings/privacy' }])
    expect(await screensOf(P3)).toMatchObject({ screens: { count: 1 }, saving: false, savingProblem: null })
    const own = await aSaving(P3)
    await savePages(world, own.id, { id: accountId, label: 'Teen 15' }, [{ at: '/settings/privacy' }, { at: '/settings/alerts' }])
    expect(await screensOf(P3)).toMatchObject({ screens: { count: 2 }, saving: false })
  })

  it('is nothing for a project without an app', async () => {
    const bare = makeWorld()
    const { body } = await request(bare.app).get(at(P1, 'app-setup')).set(bare.auth(USERS.head))
    expect(body).toMatchObject({ app: null, accounts: [], screens: null, saving: false, savingProblem: null })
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
