import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectInfo } from '../../../../src/features/evidence/auditData.js'
import type { TestAccount } from '../../../../src/features/evidence/appTypes.js'
import { createEvidenceNotices, type EvidenceNotices } from '../../../../src/features/evidence/evidenceNotices.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createNotifier, type Notifier } from '../../../../src/features/notifications/notifier.js'
import type { Notification } from '../../../../src/features/notifications/repository.js'
import { createMemoryNotifications } from '../../../helpers/memoryNotifications.js'

/**
 * Two notices. That a test account needs a person: one per episode, to the head auditor of the project holding the account. And
 * that an audit of a whole checklist has ended: one each to the person who started it and to the head auditor.
 */

const person = (userId: string) => ({ userId, userName: `Person ${userId}`, userEmail: `${userId}@company.com` })
const AT = '2026-12-27T08:00:00.000Z'
const WHY = 'The app asks this account to log in.'

const account: TestAccount = {
  id: 'acc-1', projectId: 'p-1', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.login@example.test', handles: ['teen15'], passwordCiphertext: 'sealed-password', untouched: false,
  connection: 'needs_reconnect', connectionNote: WHY, connectionCheckedAt: null, passwordTriedAt: null, createdBy: 'someone', createdAt: AT, updatedAt: AT,
}

let project: ProjectInfo | null
let memory: ReturnType<typeof createMemoryNotifications>
let notifier: Pick<Notifier, 'notify'>
let appRepo: ReturnType<typeof createMemoryAppRepository>

const notices = (): EvidenceNotices =>
  createEvidenceNotices({ notifier, people: memory.repo, audit: { getProjectInfo: async (id) => (project?.projectId === id ? project : null) }, appRepo })
const told = (): Notification[] => [...memory.rows.values()]

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  project = { projectId: 'p-1', title: 'TikTok audit', platform: 'TikTok', headAuditorId: 'head-1' }
  memory = createMemoryNotifications([person('admin')], [person('head-1'), person('head-2')])
  notifier = createNotifier({ repo: memory.repo, mailer: null, appUrl: 'https://app.test' })
  appRepo = createMemoryAppRepository()
  await appRepo.saveAppSource('p-1', { appUrl: 'https://www.social.test/foryou', loginDomains: [] }, null)
})
afterEach(() => vi.restoreAllMocks())

describe('tellReconnect', () => {
  it('tells the head auditor of the project holding the account, and nobody else', async () => {
    await notices().tellReconnect(account, WHY, AT)
    expect(told()).toHaveLength(1)
    expect(told()[0]).toMatchObject({
      userId: 'head-1',
      guidelineId: null,
      kind: 'account_reconnect',
      title: 'Teen 15 needs reconnecting',
      body: "SafetyAudit can't sign this test account in to www.social.test by itself. The app asks this account to log in. Open the project and press Reconnect beside the account.",
      link: '/projects/p-1',
    })
    expect(console.error).not.toHaveBeenCalled()
  })

  it('tells them once about the same event, and again when it happens another time', async () => {
    await notices().tellReconnect(account, WHY, AT)
    await notices().tellReconnect(account, WHY, AT)
    expect(told()).toHaveLength(1)
    await notices().tellReconnect(account, WHY, '2026-12-29T08:00:00.000Z')
    expect(told()).toHaveLength(2)
  })

  it('says nothing of the login name or the password', async () => {
    await notices().tellReconnect(account, WHY, AT)
    const text = JSON.stringify(told())
    expect(text).not.toContain(account.loginName)
    expect(text).not.toContain(account.passwordCiphertext)
  })

  it('still tells them when the app has no address any more', async () => {
    await notices().tellReconnect({ ...account, projectId: 'p-2' }, WHY, AT)
    expect(told()).toHaveLength(0)
    project = { projectId: 'p-2', title: 'Another', platform: 'TikTok', headAuditorId: 'head-2' }
    await notices().tellReconnect({ ...account, projectId: 'p-2' }, WHY, AT)
    expect(told()[0]).toMatchObject({ userId: 'head-2', body: expect.stringContaining('in to the app by itself') })
  })

  it.each([
    ['the project has no head auditor', () => { project = { ...(project as ProjectInfo), headAuditorId: null } }],
    ['the project is gone', () => { project = null }],
    ['the head auditor has no account any more', () => { project = { ...(project as ProjectInfo), headAuditorId: 'gone' } }],
  ])('tells nobody and logs it when %s', async (_what, change) => {
    change()
    await expect(notices().tellReconnect(account, WHY, AT)).resolves.toBeUndefined()
    expect(told()).toHaveLength(0)
    expect(console.error).toHaveBeenCalledTimes(1)
  })

  it('goes on when the notice cannot be sent, and logs why', async () => {
    notifier = { notify: async () => { throw new Error('the database is down') } }
    await expect(notices().tellReconnect(account, WHY, AT)).resolves.toBeUndefined()
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('the database is down')
  })
})

describe('tellAuditFinished', () => {
  const run = { id: 'run-1', projectId: 'p-1', startedBy: 'auditor-1', status: 'completed' as const, error: null }
  const outcome = { answered: 31, filled: 12, total: 122, stoppedBy: null }
  const toldWho = (): string[] => told().map((n) => n.userId).sort()

  beforeEach(() => {
    memory = createMemoryNotifications([person('admin')], [person('head-1'), person('head-2'), person('auditor-1')])
    notifier = createNotifier({ repo: memory.repo, mailer: null, appUrl: 'https://app.test' })
  })

  it('tells whoever started it and the head auditor, one notice each', async () => {
    await notices().tellAuditFinished(run, outcome)
    expect(toldWho()).toEqual(['auditor-1', 'head-1'])
    for (const notice of told()) {
      expect(notice).toMatchObject({
        guidelineId: null,
        kind: 'audit_finished',
        title: 'The AI audit of TikTok audit is finished',
        body: 'The AI answered 31 of 122 items. 12 answers are filled in, for an auditor to keep or change.',
        link: '/projects/p-1',
      })
    }
    // The end of an audit may be written twice, after a restart.
    await notices().tellAuditFinished(run, outcome)
    expect(told()).toHaveLength(2)
    await notices().tellAuditFinished({ ...run, id: 'run-2' }, outcome)
    expect(told()).toHaveLength(4)
  })

  it('tells one person once when they are both, and does not tell whoever stopped it', async () => {
    await notices().tellAuditFinished({ ...run, startedBy: 'head-1' }, outcome)
    expect(toldWho()).toEqual(['head-1'])
    await notices().tellAuditFinished({ ...run, id: 'run-2', status: 'partial' }, { ...outcome, stoppedBy: 'head-1' })
    expect(toldWho()).toEqual(['auditor-1', 'head-1'])
    await notices().tellAuditFinished({ ...run, id: 'run-3', startedBy: 'head-1', status: 'partial' }, { ...outcome, stoppedBy: 'head-1' })
    expect(told()).toHaveLength(2)
    expect(console.error).not.toHaveBeenCalled()
  })

  it.each([
    ['partial', 'Stopped; 91 items not checked.', { answered: 1, filled: 1 }, 'has ended', 'The AI answered 1 of 122 items. 1 answer is filled in, for an auditor to keep or change. Stopped; 91 items not checked.'],
    ['partial', '1 item could not be checked.', { answered: 0, filled: 0, total: 1 }, 'has ended', 'The AI answered 0 of 1 item. 1 item could not be checked.'],
    ['failed', 'No screen of the app could be saved, so nothing was audited.', { answered: 0, filled: 0 }, "couldn't be done", 'No screen of the app could be saved, so nothing was audited.'],
  ] as const)('says how it went when it is %s: %s', async (status, error, over, ending, body) => {
    await notices().tellAuditFinished({ ...run, status, error }, { ...outcome, ...over })
    expect(told()[0]).toMatchObject({ title: `The AI audit of TikTok audit ${ending}`, body })
  })

  it('tells the head auditor when nobody started it any more', async () => {
    await notices().tellAuditFinished({ ...run, startedBy: null }, outcome)
    expect(toldWho()).toEqual(['head-1'])
  })

  it('goes on when nobody can be told, and logs why', async () => {
    project = null
    await expect(notices().tellAuditFinished(run, outcome)).resolves.toBeUndefined()
    expect(told()).toHaveLength(0)
    expect(console.error).toHaveBeenCalledTimes(1)
    project = { projectId: 'p-1', title: 'TikTok audit', platform: 'TikTok', headAuditorId: 'head-1' }
    notifier = { notify: async () => { throw new Error('the database is down') } }
    await expect(notices().tellAuditFinished(run, outcome)).resolves.toBeUndefined()
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain('the database is down')
  })
})
