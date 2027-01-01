import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSignIn, sealSignIn } from '../../../../src/features/evidence/appSignIn.js'
import type { ProjectInfo } from '../../../../src/features/evidence/auditData.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import type { NewRun } from '../../../../src/features/evidence/repository.js'
import { runEvidenceJob } from '../../../../src/features/evidence/runner.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { createAppRunKit, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { PROJECT_ID, startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** A run on a project that uses the test accounts of another: what it signs in with, and where everything is written down. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

const NEW_PROJECT = 'project-2'
const info = (projectId: string): ProjectInfo => ({ projectId, title: 'An audit', platform: 'Example', headAuditorId: 'u1' })

let world: AppWorld
let kit: AppRunKit

beforeEach(async () => {
  world = await startAppWorld()
  kit = await createAppRunKit(world)
  kit.deps.app = { ...(kit.deps.app as NonNullable<typeof kit.deps.app>), autoSignIn: true }
  kit.deps.audit = { ...kit.deps.audit, getProjectInfo: async (id) => info(id), listSiblingProjects: async () => [info(PROJECT_ID), info(NEW_PROJECT)] }
  // /start shows visitors the sign-in form, and an account its home page.
  await kit.appRepo.saveAppSource(PROJECT_ID, { appUrl: `${world.social.url}/start`, loginDomains: [] }, null)
  await kit.appRepo.updateTestAccount(world.teen.id, { connection: 'connected', connectionCheckedAt: '2026-12-26T08:00:00.000Z' })
})

afterEach(async () => {
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

async function runOnNewProject(over: Partial<NewRun> = {}): Promise<EvidenceRun> {
  const run = await kit.repo.createRun({ projectId: NEW_PROJECT, startedBy: 'u1', scope: 'all', source: 'app', checkedItemIds: ['i1'], ...over })
  await runEvidenceJob(run.id, kit.deps)
  return (await kit.repo.getRun(run.id))!
}

/** The sign-in stored for the account, opened as the project holding it seals it. */
async function storedSid(accountId: string): Promise<string | undefined> {
  const blob = await kit.appRepo.getSavedSignIn(accountId)
  return blob === null ? undefined : openSignIn(blob, world.secretKey, PROJECT_ID, accountId)?.cookies.find((c) => c.name === 'sid')?.value
}

/** Stores a sign-in the practice app takes for the teen, as a person made it once in the project holding the account. */
async function connectTeen(): Promise<string> {
  const body = new URLSearchParams({ username: world.teen.loginName, password: TEEN_PASSWORD })
  const res = await fetch(`${world.social.url}/login`, { method: 'POST', body, redirect: 'manual' })
  const value = /sid=([0-9a-f]+)/.exec(res.headers.get('set-cookie') ?? '')![1]
  const cookies = [{ name: 'sid', value, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }]
  await kit.appRepo.setSavedSignIn(world.teen.id, sealSignIn({ cookies, origins: [] }, world.secretKey, PROJECT_ID, world.teen.id))
  return value
}

/** The project uses the shared accounts since before, and none of them is connected now. */
async function nobodyConnected(): Promise<void> {
  await kit.appRepo.linkAppSource(NEW_PROJECT, (await kit.appRepo.getAppSource(PROJECT_ID))!, 'u1')
  await kit.appRepo.updateTestAccount(world.teen.id, { connection: 'not_connected' })
}

const attempts = () => world.social.state().loginAttempts

describe('a run on a project that shares the accounts of another', () => {
  it('signs in with the shared sign-in, keeps it for the project holding it, and records everything under its own', async () => {
    const before = await connectTeen()
    world.social.setMode({ renewSessions: true })
    kit.scripts.i1 = [{ type: 'switch_account', account: 'Teen 15' }]
    const run = await runOnNewProject()
    expect(run.status).toBe('completed')
    // The one attempt is connectTeen's: the run typed nothing.
    expect(attempts()).toEqual([{ handle: 'teen15', ok: true }])
    const after = await storedSid(world.teen.id)
    expect(after).toBeDefined()
    expect(after).not.toBe(before)
    const steps = await kit.appRepo.listSteps(run.id)
    expect(steps.some((s) => s.accountId === world.teen.id && s.outcome === 'done')).toBe(true)
    // A help page has text and no picture.
    const pictures = (await kit.repo.listPages(run.id)).flatMap((p) => (p.screenshotPath === null ? [] : [p.screenshotPath]))
    expect(pictures.length).toBeGreaterThan(0)
    expect(pictures.every((path) => path.startsWith(`${NEW_PROJECT}/`))).toBe(true)
  })

  it('types the password of a shared account that has no sign-in yet when none is connected, and connects it where it is held', async () => {
    await nobodyConnected()
    kit.scripts.i1 = [{ type: 'switch_account', account: 'Adult 30' }]
    expect((await runOnNewProject()).status).toBe('completed')
    expect(attempts()).toEqual([{ handle: 'adult30', ok: true }])
    expect(await kit.appRepo.getTestAccount(world.adult.id)).toMatchObject({ projectId: PROJECT_ID, connection: 'connected' })
    expect(await storedSid(world.adult.id)).toBeDefined()
  })

  it('types no password of an account that is not connected while another one is', async () => {
    kit.scripts.i1 = [{ type: 'switch_account', account: 'Adult 30' }]
    await runOnNewProject()
    expect(attempts()).toEqual([])
    expect(await kit.appRepo.getTestAccount(world.adult.id)).toMatchObject({ connection: 'not_connected' })
  })

  it('still tells the judge the age of each account when its steps are judged again', async () => {
    await nobodyConnected()
    kit.scripts.i1 = [{ type: 'switch_account', account: 'Adult 30' }]
    const first = await runOnNewProject()
    const judgedBefore = kit.judged.length
    expect((await runOnNewProject({ capturedInRunId: first.id })).status).toBe('completed')
    const again = kit.judged.slice(judgedBefore)
    expect(again.map((input) => input.accounts?.map((a) => [a.label, a.age]))).toEqual([[['Adult 30', 30], ['Teen 15', 15]]])
  })

  it('says where to reconnect when every shared account needs it', async () => {
    await kit.appRepo.linkAppSource(NEW_PROJECT, (await kit.appRepo.getAppSource(PROJECT_ID))!, 'u1')
    for (const id of [world.teen.id, world.adult.id]) await kit.appRepo.updateTestAccount(id, { connection: 'needs_reconnect' })
    expect(await runOnNewProject()).toMatchObject({
      status: 'failed',
      error: 'Every test account needs reconnecting. The head auditor can reconnect one in the project they belong to, and an auditor can then start the check again.',
    })
  })

  it('ends with the reason when the accounts were removed before it started', async () => {
    for (const id of [world.teen.id, world.adult.id]) await kit.appRepo.deleteTestAccount(id)
    expect(await runOnNewProject()).toMatchObject({ status: 'failed', error: 'The app address or test accounts were removed before the run started.' })
  })
})
