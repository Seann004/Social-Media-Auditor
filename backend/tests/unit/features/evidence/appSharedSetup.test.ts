import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppRepository } from '../../../../src/features/evidence/appRepository.js'
import { connectedSetupFor, lockSetup, rememberSharedSetup, setupProjectOf, whyNobodyCanBeUsed, type SharedSetupDeps } from '../../../../src/features/evidence/appSharedSetup.js'
import type { AccountConnection } from '../../../../src/features/evidence/appTypes.js'
import type { ProjectInfo } from '../../../../src/features/evidence/auditData.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createProjectLock } from '../../../../src/features/evidence/routeSupport.js'

/** Which test accounts a project uses: its own, or those of another project of the same head auditor on the same platform. */
const NEW = 'new-project'
const HOLDER = 'holder'
const OTHER = 'other-holder'
const HEAD = 'head-1'

let appRepo: AppRepository
let projects: ProjectInfo[]
let deps: SharedSetupDeps

const project = (projectId: string, over: Partial<ProjectInfo> = {}): ProjectInfo => ({ projectId, title: `Audit ${projectId}`, platform: 'Example', headAuditorId: HEAD, ...over })
const change = (projectId: string, over: Partial<ProjectInfo>): void => {
  projects = projects.map((p) => (p.projectId === projectId ? { ...p, ...over } : p))
}

/** An app address and one test account in the project. */
async function hold(projectId: string, connection: AccountConnection, checkedAt: string | null = null): Promise<void> {
  await appRepo.saveAppSource(projectId, { appUrl: `https://app.test/${projectId}`, loginDomains: ['login.test'] }, 'u-1')
  const id = `account-of-${projectId}`
  await appRepo.addTestAccount({
    id, projectId, label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: `teen@${projectId}.test`, handles: [], passwordCiphertext: 'sealed', untouched: false, createdBy: null,
  })
  await appRepo.updateTestAccount(id, { connection, connectionCheckedAt: checkedAt })
}

const holderOf = async (projectId = NEW): Promise<string | null> => (await setupProjectOf(deps, projectId))?.source.projectId ?? null
const link = async (holder: string): Promise<void> => void (await appRepo.linkAppSource(NEW, (await appRepo.getAppSource(holder))!, 'u-1'))

beforeEach(() => {
  appRepo = createMemoryAppRepository()
  projects = [project(NEW), project(HOLDER), project(OTHER)]
  deps = {
    appRepo,
    audit: {
      getProjectInfo: async (id) => projects.find((p) => p.projectId === id) ?? null,
      listSiblingProjects: async (head, platform) => projects.filter((p) => p.headAuditorId === head && p.platform.toLowerCase() === platform.toLowerCase()),
    },
  }
})

describe('the accounts a project uses', () => {
  it('are its own when it has any, whatever else is connected', async () => {
    await hold(NEW, 'not_connected')
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.000Z')
    const setup = await setupProjectOf(deps, NEW)
    expect(setup).toMatchObject({ shared: false, source: { projectId: NEW, appUrl: `https://app.test/${NEW}` } })
    expect(setup?.accounts.map((a) => a.projectId)).toEqual([NEW])
  })

  it('are those of the project it is linked to, even if another was connected later', async () => {
    await hold(HOLDER, 'connected', '2026-12-20T08:00:00.000Z')
    await link(HOLDER)
    await hold(OTHER, 'connected', '2026-12-26T08:00:00.000Z')
    const setup = await setupProjectOf(deps, NEW)
    expect(setup).toMatchObject({ shared: true, source: { projectId: HOLDER } })
    expect(setup?.accounts.map((a) => a.projectId)).toEqual([HOLDER])
  })

  it("come with the holder's app address and log-in domains as they are now, not as they were when it was linked", async () => {
    await hold(HOLDER, 'connected', '2026-12-20T08:00:00.000Z')
    await link(HOLDER)
    await appRepo.saveAppSource(HOLDER, { appUrl: 'https://app.test/moved', loginDomains: ['accounts.test'] }, 'u-1')
    expect((await setupProjectOf(deps, NEW))?.source).toMatchObject({ appUrl: 'https://app.test/moved', loginDomains: ['accounts.test'] })
  })

  it('stay those of the linked project when they need reconnecting', async () => {
    await hold(HOLDER, 'needs_reconnect', '2026-12-20T08:00:00.000Z')
    await link(HOLDER)
    await hold(OTHER, 'connected', '2026-12-26T08:00:00.000Z')
    expect(await holderOf()).toBe(HOLDER)
  })

  it.each([
    ['has another head auditor now', () => change(HOLDER, { headAuditorId: 'head-2' })],
    ['has no accounts left', () => appRepo.deleteTestAccount(`account-of-${HOLDER}`)],
    ['is on another platform now', () => change(HOLDER, { platform: 'Another' })],
  ])('are not those of a linked project that %s', async (_why, happens) => {
    await hold(HOLDER, 'connected', '2026-12-20T08:00:00.000Z')
    await link(HOLDER)
    await happens()
    expect(await holderOf()).toBeNull()
    await hold(OTHER, 'connected', '2026-12-10T08:00:00.000Z')
    expect(await holderOf()).toBe(OTHER)
  })

  it('without a link, are those of the project whose account was checked last', async () => {
    // As text, the second one would come later.
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.500Z')
    await hold(OTHER, 'connected', '2026-12-26T08:00:00Z')
    expect(await connectedSetupFor(deps, NEW)).toBe(HOLDER)
    expect(await holderOf()).toBe(HOLDER)
  })

  it.each([
    ["another head auditor's", () => change(HOLDER, { headAuditorId: 'head-2' })],
    ["another platform's", () => change(HOLDER, { platform: 'Another' })],
  ])('are never %s', async (_whose, happens) => {
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.000Z')
    happens()
    expect(await holderOf()).toBeNull()
  })

  it.each(['not_connected', 'needs_reconnect'] as const)('are never offered while they are %s', async (connection) => {
    await hold(HOLDER, connection, '2026-12-26T08:00:00.000Z')
    expect(await holderOf()).toBeNull()
  })

  it('are offered by another project only, never by itself', async () => {
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.000Z')
    expect(await connectedSetupFor(deps, HOLDER)).toBeNull()
  })

  it('are nobody else\'s for a project without a head auditor, or one that is gone', async () => {
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.000Z')
    change(HOLDER, { headAuditorId: null })
    change(NEW, { headAuditorId: null })
    expect(await holderOf()).toBeNull()
    expect(await holderOf('gone')).toBeNull()
  })

  it('are missing while a project has accounts and no app address yet', async () => {
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.000Z')
    await appRepo.addTestAccount({
      id: 'own', projectId: NEW, label: 'Adult 30', ageGroup: 'adult', age: 30, loginName: 'adult@example.test', handles: [], passwordCiphertext: 'sealed', untouched: false, createdBy: null,
    })
    expect(await setupProjectOf(deps, NEW)).toBeNull()
  })
})

describe('rememberSharedSetup', () => {
  it('links the project to the one holding the accounts, once', async () => {
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.000Z')
    const setup = (await setupProjectOf(deps, NEW))!
    expect(await appRepo.getAppSource(NEW)).toBeNull()
    await rememberSharedSetup(deps, NEW, setup, 'u-1')
    expect(await appRepo.listSharingProjects(HOLDER)).toEqual([NEW])
    const linkAgain = vi.spyOn(appRepo, 'linkAppSource')
    await rememberSharedSetup(deps, NEW, setup, 'u-1')
    expect(linkAgain).not.toHaveBeenCalled()
  })

  it('does nothing for a project with its own accounts', async () => {
    await hold(NEW, 'connected', '2026-12-26T08:00:00.000Z')
    await rememberSharedSetup(deps, NEW, (await setupProjectOf(deps, NEW))!, 'u-1')
    expect((await appRepo.getAppSource(NEW))?.sharedFromProjectId).toBeNull()
  })
})

describe('lockSetup', () => {
  const acquire = createProjectLock()
  const isFree = (projectId: string): boolean => {
    const release = acquire(projectId)
    release?.()
    return release !== null
  }

  it('locks the project and the one holding its accounts, until it is released', async () => {
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.000Z')
    const locked = await lockSetup({ ...deps, acquire }, NEW)
    expect(locked?.setup?.source.projectId).toBe(HOLDER)
    expect([isFree(NEW), isFree(HOLDER), isFree(OTHER)]).toEqual([false, false, true])
    locked?.release()
    expect([isFree(NEW), isFree(HOLDER)]).toEqual([true, true])
  })

  it('locks only the project itself when it has its own accounts, or none', async () => {
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.000Z')
    const own = await lockSetup({ ...deps, acquire }, HOLDER)
    expect(own?.setup?.shared).toBe(false)
    expect([isFree(HOLDER), isFree(NEW)]).toEqual([false, true])
    own?.release()
    change(NEW, { platform: 'Another' })
    const none = await lockSetup({ ...deps, acquire }, NEW)
    expect(none?.setup).toBeNull()
    none?.release()
    expect(isFree(NEW)).toBe(true)
  })

  it('is refused, and holds nothing, while either of them is locked', async () => {
    await hold(HOLDER, 'connected', '2026-12-26T08:00:00.000Z')
    for (const [taken, other] of [[NEW, HOLDER], [HOLDER, NEW]]) {
      const release = acquire(taken)!
      expect(await lockSetup({ ...deps, acquire }, NEW)).toBeNull()
      expect(isFree(other)).toBe(true)
      release()
    }
  })

  it('holds nothing when the set-up can not be read', async () => {
    const failing: SharedSetupDeps = { ...deps, audit: { ...deps.audit, getProjectInfo: async () => Promise.reject(new Error('database down')) } }
    await expect(lockSetup({ ...failing, acquire }, NEW)).rejects.toThrow('database down')
    expect(isFree(NEW)).toBe(true)
  })
})

describe('whyNobodyCanBeUsed', () => {
  it('says nothing while one account can still be used', async () => {
    await hold(NEW, 'not_connected')
    expect(whyNobodyCanBeUsed((await setupProjectOf(deps, NEW))!)).toBeNull()
  })

  it("says where to reconnect: beside the account, or in the project holding it", async () => {
    await hold(HOLDER, 'needs_reconnect')
    await link(HOLDER)
    expect(whyNobodyCanBeUsed((await setupProjectOf(deps, HOLDER))!)).toBe('Every test account needs reconnecting. The head auditor can reconnect one, and an auditor can then start the check again.')
    expect(whyNobodyCanBeUsed((await setupProjectOf(deps, NEW))!)).toBe(
      'Every test account needs reconnecting. The head auditor can reconnect one in the project they belong to, and an auditor can then start the check again.',
    )
  })
})
