import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it } from 'vitest'
import type { AppRepository } from '../../../../src/features/evidence/appRepository.js'
import type { NewTestAccount } from '../../../../src/features/evidence/appTypes.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createSupabaseAppRepository } from '../../../../src/features/evidence/supabaseAppRepository.js'
import { resetTables, supabase } from '../../../helpers/fakeSupabase.js'

const T1 = '2026-12-27T01:00:00.000Z'
const T2 = '2026-12-28T02:00:00.000Z'

const variants: [string, () => AppRepository][] = [
  ['memory', () => createMemoryAppRepository()],
  ['supabase', () => createSupabaseAppRepository(supabase as unknown as SupabaseClient)],
]

describe.each(variants)('whether a test account is connected, and which project holds it (%s)', (_name, create) => {
  let repo: AppRepository
  let projectId: string
  beforeEach(() => {
    resetTables()
    repo = create()
    projectId = randomUUID()
  })

  const account = (label: string, project = projectId): NewTestAccount => ({
    id: randomUUID(),
    projectId: project,
    label,
    ageGroup: 'under_18',
    age: 15,
    loginName: 'teen@example.test',
    handles: [],
    passwordCiphertext: 'v1.iv.tag.cipher',
    untouched: false,
    createdBy: null,
  })

  it('a new account is not connected, with no reason and no dates', async () => {
    const added = await repo.addTestAccount(account('Teen 15'))
    const start = { connection: 'not_connected', connectionNote: null, connectionCheckedAt: null, passwordTriedAt: null }
    expect(added).toMatchObject(start)
    expect(await repo.getTestAccount(added.id)).toMatchObject(start)
  })

  it('the four connection fields read back as they were changed, and the rest stays', async () => {
    const { id } = await repo.addTestAccount(account('Teen 15'))
    const state = { connection: 'needs_reconnect', connectionNote: 'The app asked for a code.', connectionCheckedAt: T1, passwordTriedAt: T2 } as const
    await repo.updateTestAccount(id, state)
    expect(await repo.getTestAccount(id)).toMatchObject({ ...state, label: 'Teen 15', loginName: 'teen@example.test' })
  })

  it('a password try is written down once: whoever saw the same old state is refused', async () => {
    const { id } = await repo.addTestAccount(account('Teen 15'))
    const other = await repo.addTestAccount(account('Adult 30'))
    expect(await repo.claimPasswordTry(id, null, T1)).toBe(true)
    expect(await repo.claimPasswordTry(id, null, T2)).toBe(false)
    expect((await repo.getTestAccount(id))?.passwordTriedAt).toBe(T1)
    expect(await repo.claimPasswordTry(id, T1, T2)).toBe(true)
    expect((await repo.getTestAccount(id))?.passwordTriedAt).toBe(T2)
    expect((await repo.getTestAccount(other.id))?.passwordTriedAt).toBeNull()
    expect(await repo.claimPasswordTry(randomUUID(), null, T1)).toBe(false)
  })

  it('a project links to the one holding the accounts, and shows its address', async () => {
    const holderId = randomUUID()
    const holder = await repo.saveAppSource(holderId, { appUrl: 'https://app.example/', loginDomains: ['login.example'] }, null)
    expect(holder.sharedFromProjectId).toBeNull()

    const linked = await repo.linkAppSource(projectId, holder, null)
    expect(linked).toMatchObject({ projectId, appUrl: 'https://app.example/', loginDomains: ['login.example'], sharedFromProjectId: holderId })
    expect((await repo.getAppSource(projectId))?.sharedFromProjectId).toBe(holderId)
    expect(await repo.listSharingProjects(holderId)).toEqual([projectId])
    expect(await repo.listSharingProjects(projectId)).toEqual([])
  })

  it('an address of its own ends the link', async () => {
    const holderId = randomUUID()
    const holder = await repo.saveAppSource(holderId, { appUrl: 'https://app.example/', loginDomains: [] }, null)
    await repo.linkAppSource(projectId, holder, null)
    const own = await repo.saveAppSource(projectId, { appUrl: 'https://other.example/', loginDomains: [] }, null)
    expect(own.sharedFromProjectId).toBeNull()
    expect((await repo.getAppSource(projectId))?.appUrl).toBe('https://other.example/')
    expect(await repo.listSharingProjects(holderId)).toEqual([])
  })

  it('gives the accounts of several projects, and nobody else’s', async () => {
    const [second, stranger] = [randomUUID(), randomUUID()]
    const mine = [await repo.addTestAccount(account('Teen 15')), await repo.addTestAccount(account('Adult 30', second))]
    await repo.addTestAccount(account('Teen 15', stranger))
    const got = await repo.listAccountsOfProjects([projectId, second])
    expect(got.map((a) => a.id).sort()).toEqual(mine.map((a) => a.id).sort())
    expect(await repo.listAccountsOfProjects([])).toEqual([])
  })
})
