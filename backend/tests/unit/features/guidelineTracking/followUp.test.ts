import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFollowUp, type FollowUp } from '../../../../src/features/guidelineTracking/followUp.js'
import { createTracker, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { createNotifier } from '../../../../src/features/notifications/notifier.js'
import { createMemoryNotifications, type MemoryNotifications } from '../../../helpers/memoryNotifications.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const G = 'g-1'
const person = (userId: string) => ({ userId, userName: userId, userEmail: `${userId}@company.com` })
const code = (verb: string) => buildPdf([textPage([`1.1 Services ${verb} verify the age of each user.`])])

let tracking: MemoryTracking
let notices: MemoryNotifications
let tracker: Tracker
let followUp: FollowUp
let now: Date

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  now = new Date('2026-12-14T08:00:00.000Z')
  tracking = createMemoryTracking({ [G]: 'Child Code' })
  notices = createMemoryNotifications([person('admin'), person('boss')], [person('head'), person('boss')])
  tracker = createTracker({ repo: tracking.repo, files: tracking.files, web: { open: async () => { throw new Error() }, printPage: async () => { throw new Error() } }, now: () => now })
  followUp = createFollowUp({ repo: tracking.repo, people: notices.repo, notifier: createNotifier({ repo: notices.repo, mailer: null, appUrl: 'https://app.test', now: () => now }), now: () => now })
  await tracker.upload(G, { bytes: code('should'), fileName: 'a.pdf', label: null }, 'admin')
})
afterEach(() => vi.restoreAllMocks())

const secondVersion = () => tracker.upload(G, { bytes: code('must'), fileName: 'b.pdf', label: null }, 'admin')
const told = () => [...notices.rows.values()]

describe('after a new version', () => {
  it('tells the admins and the affected heads once each which PDF was saved and what changed', async () => {
    const v2 = await secondVersion()
    await followUp.newVersion(v2)
    // Not the admin who uploaded it.
    expect(told().map((n) => n.userId).sort()).toEqual(['boss', 'head'])
    const [boss, head] = ['boss', 'head'].map((id) => told().find((n) => n.userId === id)!)
    expect(boss).toMatchObject({ title: 'New version of Child Code', link: expect.stringContaining(`to=${v2.id}`), kind: 'new_version' })
    expect(boss.body).toBe('Version 2 was saved: 1 change.\n1 reworded.')
    expect(head.body).toBe('Version 2 was saved: 1 change.\n1 reworded.\nYour running audits keep the checklist they started with.')
    expect(tracking.versions.get(v2.id)?.followedUpAt).toBe(now.toISOString())
  })
  it('names the edition when the version has a name, and says when the wording is the same', async () => {
    const v2 = await secondVersion()
    await followUp.newVersion({ ...v2, label: '2026 edition', changeCounts: { added: 0, removed: 0, modified: 0, moved: 0 } })
    expect(told()[0].body).toBe('Version 2 (2026 edition) was saved. The wording is the same.')
  })
  it('promises nothing about the checklist: an admin starts its update', async () => {
    await followUp.newVersion(await secondVersion())
    for (const { body } of told()) expect(body).not.toMatch(/checklist update|judged|stricter/)
  })
  it('finishes what a restart cut off, without telling anyone twice', async () => {
    const v2 = await secondVersion()
    await followUp.catchUp()
    expect(told()).toEqual([])
    now = new Date('2026-12-14T09:00:00.000Z')
    await followUp.catchUp()
    expect(told()).toHaveLength(2)
    await tracking.repo.patchVersion(v2.id, { followedUpAt: null })
    await followUp.catchUp()
    expect(told()).toHaveLength(2)
  })
})

describe('trouble with a website', () => {
  const trouble = { guidelineId: G, url: 'https://regulator.test/a', problem: 'refused' as const, reason: 'It refused.' }
  it('reminds the admins at most every 30 days, with the address and the place to upload', async () => {
    await followUp.trouble(trouble)
    await followUp.trouble(trouble)
    expect(told().map((n) => n.userId).sort()).toEqual(['admin', 'boss'])
    expect(told()[0]).toMatchObject({ kind: 'blocked', link: `/guidelines/${G}/versions?upload=1`, body: expect.stringContaining('https://regulator.test/a') })
    // Another month, or another problem with the same website, is no reason to ask again.
    now = new Date('2027-01-02T08:00:00.000Z')
    await followUp.trouble(trouble)
    await followUp.trouble({ ...trouble, problem: 'failing' })
    expect(told()).toHaveLength(2)
    now = new Date('2027-01-14T08:00:00.000Z')
    await followUp.trouble({ ...trouble, problem: 'failing' })
    expect(told().filter((n) => n.kind === 'check_failed')).toHaveLength(2)
  })
})

describe('new PDFs on a website', () => {
  const news = { guidelineId: G, count: 3, best: { label: 'Code version 3 draft', share: 0.82, flag: 'likely' as const }, foundAt: '2026-12-14T08:00:00.000Z' }
  it('tells the admins once per check, with the number and the most alike PDF', async () => {
    await followUp.foundPdfs(news)
    await followUp.foundPdfs(news)
    expect(told().map((n) => n.userId).sort()).toEqual(['admin', 'boss'])
    expect(told()[0]).toMatchObject({
      kind: 'possible_version', title: '3 new PDFs found for Child Code', link: '/guidelines/g-1/versions',
      body: 'The most alike is "Code version 3 draft": it has 82% of the text of a saved version, so it is likely a new version.\nOpen its Versions page and choose what to do with each.',
    })
    await followUp.foundPdfs({ ...news, foundAt: '2026-12-21T08:00:00.000Z' })
    expect(told()).toHaveLength(4)
  })
  it('says of a very different PDF with a fitting name that it may be a rewritten version', async () => {
    await followUp.foundPdfs({ ...news, count: 1, best: { label: 'Code, version 3', share: 0.06, backShare: 0.05, flag: 'unsure' } })
    expect(told()[0].body).toBe('It is "Code, version 3": it has 6% of the text of a saved version, but its name fits a newer edition, so it may be a rewritten version.\nOpen its Versions page and choose what to do with it.')
  })
  it('keeps its sentence for a PDF that is only unsure', async () => {
    await followUp.foundPdfs({ ...news, count: 1, best: { label: 'Code, version 3', share: 0.3, backShare: 0.3, flag: 'unsure' } })
    expect(told()[0].body).toContain('it has 30% of the text of a saved version, so it may be a new version or another document.')
  })
  it('names a single PDF, also one that could not be read', async () => {
    await followUp.foundPdfs({ ...news, count: 1, best: { label: 'Scanned code', share: null, flag: null } })
    expect(told()[0]).toMatchObject({ title: 'New PDF found for Child Code', body: '"Scanned code" could not be read. Please look at it yourself.\nOpen its Versions page and choose what to do with it.' })
  })
})
