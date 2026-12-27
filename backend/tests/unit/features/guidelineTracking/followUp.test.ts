import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFollowUp, type FollowUp } from '../../../../src/features/guidelineTracking/followUp.js'
import type { Review } from '../../../../src/features/guidelineTracking/review.js'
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
let suggest: ReturnType<typeof vi.fn<Review['suggest']>>
let explainAll: ReturnType<typeof vi.fn<Review['explainAll']>>

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  now = new Date('2026-12-14T08:00:00.000Z')
  tracking = createMemoryTracking({ [G]: 'Child Code' })
  notices = createMemoryNotifications([person('admin'), person('boss')], [person('head'), person('boss')])
  tracker = createTracker({ repo: tracking.repo, files: tracking.files, web: { open: async () => { throw new Error() }, printPage: async () => { throw new Error() } }, now: () => now })
  suggest = vi.fn(async () => ({ suggestions: [{}, {}] as never, problem: null }))
  explainAll = vi.fn(async () => ({}) as never)
  const compare: Review['compare'] = async (...ids) => ({ ...(await tracker.compare(...ids)), changes: [{ meaning: { direction: 'stricter' } }, { meaning: { direction: 'looser' } }, { meaning: null }] as never, unjudged: 1, canAsk: true })
  followUp = createFollowUp({ repo: tracking.repo, review: { compare, suggest, explainAll }, people: notices.repo, notifier: createNotifier({ repo: notices.repo, mailer: null, appUrl: 'https://app.test', now: () => now }), now: () => now })
  await tracker.upload(G, { bytes: code('should'), fileName: 'a.pdf', label: null }, 'admin')
})
afterEach(() => vi.restoreAllMocks())

const secondVersion = () => tracker.upload(G, { bytes: code('must'), fileName: 'b.pdf', label: null }, 'admin')
const told = () => [...notices.rows.values()]

describe('after a new version', () => {
  it('prepares the suggestions, then tells the admins and the affected heads once each', async () => {
    const v2 = await secondVersion()
    await followUp.newVersion(v2)
    expect(suggest).toHaveBeenCalledWith(G, expect.any(String), v2.id)
    // Not the admin who uploaded it.
    expect(told().map((n) => n.userId).sort()).toEqual(['boss', 'head'])
    const [boss, head] = ['boss', 'head'].map((id) => told().find((n) => n.userId === id)!)
    expect(boss).toMatchObject({ title: 'New version of Child Code', link: expect.stringContaining(`to=${v2.id}`), kind: 'new_version' })
    expect(boss.body).toMatch(/1 reworded/)
    expect(boss.body).toMatch(/1 change makes it stricter, 1 looser/)
    expect(boss.body).toMatch(/2 checklist updates/)
    expect(boss.body).toMatch(/1 change could not be judged/)
    expect(head.body).not.toMatch(/judged/)
    expect(head.body).toMatch(/running audits keep/i)
    expect(tracking.versions.get(v2.id)?.followedUpAt).toBe(now.toISOString())
  })
  it('judges every change before it works out the suggestions', async () => {
    await followUp.newVersion(await secondVersion())
    expect(explainAll).toHaveBeenCalledTimes(1)
    expect(explainAll.mock.invocationCallOrder[0]).toBeLessThan(suggest.mock.invocationCallOrder[0])
  })
  it('still tells everyone when the suggestions fail', async () => {
    suggest.mockRejectedValue(new Error('AI down'))
    await followUp.newVersion(await secondVersion())
    expect(told()).toHaveLength(2)
  })
  it('saves the unsaved checklist changes as their own version before the new PDF\'s suggestions are made', async () => {
    const freezeBeforeNewPdf = vi.fn(async () => ({ id: 'cv-2', number: '1.1' }))
    const withVersions = createFollowUp({ repo: tracking.repo, review: { compare: async (...ids) => ({ ...(await tracker.compare(...ids)), changes: [], unjudged: 0, canAsk: true }), suggest, explainAll }, people: notices.repo, notifier: createNotifier({ repo: notices.repo, mailer: null, appUrl: 'https://app.test', now: () => now }), versions: { freezeBeforeNewPdf }, now: () => now })
    await withVersions.newVersion(await secondVersion())
    expect(freezeBeforeNewPdf).toHaveBeenCalledWith(G)
    expect(freezeBeforeNewPdf.mock.invocationCallOrder[0]).toBeLessThan(suggest.mock.invocationCallOrder[0])
  })
  it('still makes the suggestions and tells everyone when saving the unsaved changes fails, and says so in the log', async () => {
    const freezeBeforeNewPdf = vi.fn(async () => { throw new Error('database down') })
    const withVersions = createFollowUp({ repo: tracking.repo, review: { compare: async (...ids) => ({ ...(await tracker.compare(...ids)), changes: [], unjudged: 0, canAsk: true }), suggest, explainAll }, people: notices.repo, notifier: createNotifier({ repo: notices.repo, mailer: null, appUrl: 'https://app.test', now: () => now }), versions: { freezeBeforeNewPdf }, now: () => now })
    await withVersions.newVersion(await secondVersion())
    expect(suggest).toHaveBeenCalledTimes(1)
    expect(told()).toHaveLength(2)
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/unsaved checklist changes/i), 'database down')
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

describe('a possible new version', () => {
  const possible = { guidelineId: G, url: 'https://regulator.test/code-v3-draft.pdf', label: 'Code version 3 draft', share: 0.32, foundAt: '2026-12-14T08:00:00.000Z' }
  it('tells the admins once, with the PDF, its share and the Websites page', async () => {
    await followUp.possibleVersion(possible)
    await followUp.possibleVersion(possible)
    expect(told().map((n) => n.userId).sort()).toEqual(['admin', 'boss'])
    expect(told()[0]).toMatchObject({
      kind: 'possible_version', title: 'Possible new version of Child Code', link: '/guidelines/websites',
      body: expect.stringContaining('Code version 3 draft'),
    })
    expect(told()[0].body).toContain('32%')
    expect(told()[0].body).toContain(possible.url)
  })
})
