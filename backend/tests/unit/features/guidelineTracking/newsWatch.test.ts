import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NewsFind, NewsSearch } from '../../../../src/features/guidelineTracking/newsSearch.js'
import { createNewsWatch } from '../../../../src/features/guidelineTracking/newsWatch.js'
import type { GuidelineSource, GuidelineVersion } from '../../../../src/features/guidelineTracking/repository.js'
import type { PdfText } from '../../../../src/features/guidelineTracking/types.js'
import { createNotifier } from '../../../../src/features/notifications/notifier.js'
import { createMemoryNotifications, type MemoryNotifications } from '../../../helpers/memoryNotifications.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'

const ICO = 'UK_ICO_checklist'
const FIND: NewsFind = { edition: 'Version 3', publishedOn: '2026-11-02', sourceUrl: 'https://news.test/a', summary: 'It is out.' }
const DAY = 24 * 60 * 60 * 1000

let tracking: MemoryTracking
let notices: MemoryNotifications
let now: Date
let search: ReturnType<typeof vi.fn<NewsSearch>>
/** The saved PDFs' text by version id. Undefined: no reader, as before. */
let printed: Record<string, PdfText | Error> | undefined

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  now = new Date('2026-12-16T08:00:00.000Z')
  search = vi.fn<NewsSearch>(async () => null)
  printed = undefined
  notices = createMemoryNotifications([{ userId: 'admin', userName: 'admin', userEmail: 'admin@company.com' }], [])
})
afterEach(() => vi.restoreAllMocks())

function watch(guidelines: Record<string, string>) {
  tracking = createMemoryTracking(guidelines)
  return fresh()
}
/** As after a restart: nothing is remembered but what is saved. */
const textOf = async (v: GuidelineVersion): Promise<PdfText> => {
  const text = printed?.[v.id]
  if (!text) throw new Error(`no file for ${v.id}`)
  if (text instanceof Error) throw text
  return text
}
const fresh = () => createNewsWatch({ repo: tracking.repo, people: notices.repo, search, now: () => now, textOf: printed ? textOf : undefined, notifier: createNotifier({ repo: notices.repo, mailer: null, appUrl: 'https://app.test', now: () => now }) })
const later = (days: number) => { now = new Date(now.getTime() + days * DAY) }
const told = () => [...notices.rows.values()]
const version = (over: Partial<GuidelineVersion>) => ({ id: 'v1', guidelineId: 'g', versionNo: 1, label: null, origin: 'upload', archivedAt: null, fileName: 'code-2-1.pdf', createdAt: '2026-10-01T00:00:00Z', ...over }) as GuidelineVersion
const source = (over: Partial<GuidelineSource>) => ({ guidelineId: 'g', url: 'https://other.test/rules', lastStatus: 'unchanged', lastDetail: null, ...over }) as GuidelineSource

describe('the weekly news watch', () => {
  it('asks about a website known to refuse the app, also when it is not tracked yet', async () => {
    await watch({ g: ICO }).runDue()
    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0][0]).toMatchObject({ title: expect.stringContaining('Age appropriate design'), have: null, since: '2026-06-19', today: '2026-12-16' })
    expect(tracking.checks[0]).toMatchObject({ guidelineId: 'g', status: 'unchanged', trigger: 'schedule', detail: expect.stringMatching(/^AI news search: /) })
    expect(told()).toEqual([])
  })
  it('is a second check for a PDF that the app can read itself, because it can move to another page', async () => {
    const w = watch({ g: 'My own list', h: 'EDPB checklist' })
    await tracking.repo.saveSource(source({ mode: 'link' }))
    await tracking.repo.insertVersion(version({ origin: 'website' }))
    search.mockResolvedValue(FIND)
    await w.runDue()
    expect(search.mock.calls.map(([q]) => q.title)).toEqual(['My own list', expect.stringContaining('Guidelines 03/2022')])
    const bodyOf = (id: string) => told().find((n) => n.guidelineId === id)?.body
    expect(bodyOf('g')).toMatch(/also change the tracked address/)
    expect(bodyOf('h')).not.toMatch(/also change the tracked address/)
  })
  it('does not take an older edition that waits for the new one', async () => {
    const w = watch({ g: 'My own list' })
    await tracking.repo.saveSource(source({ mode: 'file' }))
    await tracking.repo.insertVersion(version({ origin: 'website' }))
    await tracking.repo.addFound([{
      id: 'f1', guidelineId: 'g', url: 'https://other.test/v1', label: 'Rules, version 1', share: 0.9, backShare: 0.9, flag: 'older', textHash: 'h', turnedDown: [], problem: null, tries: 0,
      status: 'waiting', foundAt: now.toISOString(), readAt: now.toISOString(), decidedAt: null,
    }])
    search.mockResolvedValue(FIND)
    await w.runDue()
    expect(told()[0].body).not.toMatch(/waits for your decision/)
    expect(told()[0].link).toMatch(/\?upload=1$/)
  })
  it('points to the PDF that waits, instead of asking for an upload or another address', async () => {
    const w = watch({ g: 'My own list' })
    await tracking.repo.saveSource(source({ mode: 'file' }))
    await tracking.repo.insertVersion(version({ origin: 'website' }))
    await tracking.repo.addFound([{
      id: 'f1', guidelineId: 'g', url: 'https://other.test/rules', label: 'Rules', share: 0.9, backShare: 0.9, flag: 'likely', textHash: 'h', turnedDown: [], problem: null, tries: 0,
      status: 'waiting', foundAt: now.toISOString(), readAt: now.toISOString(), decidedAt: null,
    }])
    search.mockResolvedValue(FIND)
    await w.runDue()
    expect(told()[0].body).toMatch(/A PDF that a check found waits for your decision/)
    expect(told()[0].body).not.toMatch(/did not see it|upload it here/)
    expect(told()[0].link).toBe('/guidelines/g/versions')
  })
  it.each([
    ['a guideline without a website', null],
    ['a web page that can be read', source({ mode: 'page' })],
    ['a website that is only checked by hand', source({ mode: 'file', frequency: 'manual' })],
  ])('leaves out %s', async (_what, tracked) => {
    const w = watch({ g: 'My own list' })
    if (tracked) await tracking.repo.saveSource(tracked)
    await w.runDue()
    expect(search).not.toHaveBeenCalled()
  })
  it.each([
    ['refused the last check', source({ lastStatus: 'failed', lastDetail: 'The website refused the automated visit (HTTP 403).' }), null],
    ['is read through an archive copy', source({}), version({ origin: 'archive', archivedAt: '2026-09-01T00:00:00Z' })],
  ])('covers any other tracked website that %s', async (_what, tracked, saved) => {
    const w = watch({ g: 'My own list' })
    await tracking.repo.saveSource(tracked)
    if (saved) await tracking.repo.insertVersion(saved)
    await w.runDue()
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ title: 'My own list', publisher: null, address: 'https://other.test/rules' }))
  })
  it('tells which edition is here, and how old it is', async () => {
    const w = watch({ g: ICO })
    await tracking.repo.insertVersion(version({ label: 'Version 2.1' }))
    await w.runDue()
    expect(search.mock.calls[0][0]).toMatchObject({ since: '2026-10-01', have: expect.stringMatching(/Version 2\.1.*code-2-1\.pdf/) })
  })
  it('asks once a week, also after a restart', async () => {
    await watch({ g: ICO }).runDue()
    later(6)
    await fresh().runDue()
    expect(search).toHaveBeenCalledTimes(1)
    later(1)
    await fresh().runDue()
    expect(search).toHaveBeenCalledTimes(2)
  })
  it('tells the admins once, with the source and the place to upload', async () => {
    search.mockResolvedValue(FIND)
    await watch({ g: ICO }).runDue()
    expect(told()).toHaveLength(1)
    expect(told()[0]).toMatchObject({ userId: 'admin', kind: 'new_version', link: '/guidelines/g/versions?upload=1', title: `There may be a new edition of ${ICO}` })
    expect(told()[0].body).toContain('https://news.test/a')
    expect(told()[0].body).toContain('https://ico.org.uk/')
    expect(tracking.checks[0]).toMatchObject({ status: 'new_version', versionId: null, detail: expect.stringContaining('Version 3') })
    later(7)
    search.mockResolvedValue({ ...FIND, publishedOn: '2026-11', sourceUrl: 'https://news.test/b' })
    await fresh().runDue()
    expect(told()).toHaveLength(1)
    later(60)
    search.mockResolvedValue({ ...FIND, publishedOn: '2027-01-20' })
    await fresh().runDue()
    expect(told()).toHaveLength(2)
  })
  it('says how to save a guideline that is a set of web pages, not a PDF', async () => {
    search.mockResolvedValue(FIND)
    await watch({ g: 'Australia_eSafety_checklist_v1', h: ICO }).runDue()
    expect(search.mock.calls.map(([q]) => [q.title, q.webPages])).toEqual([['Safety by Design', true], [expect.stringContaining('Age appropriate design'), false]])
    const bodyOf = (id: string) => told().find((n) => n.guidelineId === id)?.body
    expect(bodyOf('g')).toMatch(/save .* as a PDF/i)
    expect(bodyOf('g')).not.toMatch(/download the PDF/)
    expect(bodyOf('h')).toMatch(/download the PDF/)
  })
  it('does not use up the monthly reminder to look by hand', async () => {
    search.mockResolvedValue(FIND)
    await watch({ g: ICO }).runDue()
    expect(await notices.repo.wasRemindedSince('g', '2026-01-01T00:00:00Z')).toBe(false)
  })
  it('asks once for two guidelines made from the same document, and tells about both', async () => {
    search.mockResolvedValue(FIND)
    await watch({ g: ICO, h: 'Age appropriate design' }).runDue()
    expect(search).toHaveBeenCalledTimes(1)
    expect(tracking.checks.map((c) => c.guidelineId).sort()).toEqual(['g', 'h'])
    expect(told().map((n) => n.guidelineId).sort()).toEqual(['g', 'h'])
  })
  it('only tells about a guideline whose saved edition is older than the find', async () => {
    search.mockResolvedValue(FIND)
    const w = watch({ g: ICO, h: 'Age appropriate design' })
    await tracking.repo.insertVersion(version({ createdAt: '2026-12-01T00:00:00Z' }))
    await w.runDue()
    expect(told().map((n) => n.guidelineId)).toEqual(['h'])
  })
  it('tries a failed search again the next day, and goes on with the others', async () => {
    search.mockRejectedValueOnce(new Error('Claude credit balance is used up'))
    await watch({ g: ICO, h: 'Australia_eSafety_checklist' }).runDue()
    expect(search).toHaveBeenCalledTimes(2)
    expect(tracking.checks.map((c) => c.status).sort()).toEqual(['failed', 'unchanged'])
    expect(tracking.checks.find((c) => c.status === 'failed')?.detail).not.toMatch(/credit/)
    await fresh().runDue()
    expect(search).toHaveBeenCalledTimes(2)
    later(1)
    await fresh().runDue()
    expect(search).toHaveBeenCalledTimes(3)
  })
  it('does not pay again every few minutes when the result cannot be saved', async () => {
    const w = watch({ g: ICO })
    tracking.repo.addCheck = async () => { throw new Error('database down') }
    await w.runDue()
    await w.runDue()
    expect(search).toHaveBeenCalledTimes(1)
  })
  it('never rejects, and does nothing without a search', async () => {
    const w = watch({ g: ICO })
    tracking.repo.listGuidelines = async () => { throw new Error('database down') }
    await expect(w.runDue()).resolves.toBeUndefined()
    const off = createNewsWatch({ repo: tracking.repo, people: notices.repo, search: null, notifier: { notify: vi.fn(), sendWaiting: vi.fn() } })
    await expect(off.runDue()).resolves.toBeUndefined()
  })
})

/** A document whose lines are these. */
function docOf(...lines: string[]): PdfText {
  return {
    pageCount: 1,
    lines: lines.map((line, i) => ({
      page: 1, size: 0.01, top: i, bottom: i + 1,
      words: line.split(/\s+/).filter(Boolean).map((text) => ({ text, key: text.toLowerCase(), rects: [] })),
    })),
  }
}

const EDPB = 'EDPB checklist'
const FIRST = docOf('Guidelines 03/2022 on dark patterns', 'Version 1.0', 'Adopted on 14 March 2022')
const SECOND = docOf('Guidelines 03/2022 on deceptive design patterns', 'Version 2.0', 'Adopted on 14 February 2023')
const V2_FIND: NewsFind = { edition: 'Version 2.0', publishedOn: '2023-02-14', sourceUrl: 'https://news.test/v2', summary: 'Version 2.0 was adopted.' }

describe('the news watch, by when the edition here was published', () => {
  it('asks for an edition published after the one here, not after the day it was saved', async () => {
    printed = { v1: FIRST }
    const w = watch({ g: EDPB })
    await tracking.repo.insertVersion(version({ label: 'Edition 1.0', fileName: 'edpb-v1.pdf', createdAt: '2026-12-01T00:00:00Z' }))
    await w.runDue()
    expect(search.mock.calls[0][0]).toMatchObject({ since: '2022-03-14', have: expect.stringMatching(/Edition 1\.0.*published 2022-03-14.*edpb-v1\.pdf.*saved in the app on 2026-12-01/) })
  })
  it('takes the whole month when only the month is printed', async () => {
    printed = { v1: docOf('Published: March 2022') }
    const w = watch({ g: EDPB })
    await tracking.repo.insertVersion(version({ createdAt: '2026-12-01T00:00:00Z' }))
    await w.runDue()
    expect(search.mock.calls[0][0].since).toBe('2022-03-31')
  })
  it('keeps the day it was saved when no date is printed', async () => {
    printed = { v1: docOf('Age appropriate design', 'Contents') }
    const w = watch({ g: ICO })
    await tracking.repo.insertVersion(version({ createdAt: '2026-12-01T00:00:00Z' }))
    await w.runDue()
    expect(search.mock.calls[0][0]).toMatchObject({ since: '2026-12-01', have: expect.stringContaining('publication date not known') })
  })
  it('keeps the day it was saved when the PDF cannot be read, and still asks', async () => {
    printed = { v1: new Error('storage down') }
    const w = watch({ g: ICO })
    await tracking.repo.insertVersion(version({ createdAt: '2026-12-01T00:00:00Z' }))
    await w.runDue()
    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0][0].since).toBe('2026-12-01')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('publication date'), 'storage down')
  })
  it('keeps the day of an archive copy when no date is printed', async () => {
    printed = { v1: docOf('Age appropriate design') }
    const w = watch({ g: ICO })
    await tracking.repo.insertVersion(version({ origin: 'archive', archivedAt: '2026-08-05T00:00:00Z', createdAt: '2026-12-01T00:00:00Z' }))
    await w.runDue()
    expect(search.mock.calls[0][0].since).toBe('2026-08-05')
  })
  it('tells about an edition that came out before the older one here was saved', async () => {
    printed = { v1: FIRST }
    search.mockResolvedValue(V2_FIND)
    const w = watch({ g: EDPB })
    await tracking.repo.insertVersion(version({ label: 'Edition 1.0', createdAt: '2026-12-01T00:00:00Z' }))
    await w.runDue()
    expect(told()).toHaveLength(1)
    expect(told()[0].title).toBe(`There may be a new edition of ${EDPB}`)
    expect(tracking.checks[0]).toMatchObject({ status: 'new_version', detail: expect.stringContaining('Version 2.0') })
  })
  it('asks once for two editions of one document, and tells each only of a later one', async () => {
    printed = { v1: FIRST, v2: SECOND }
    search.mockResolvedValue(V2_FIND)
    const w = watch({ g: EDPB, h: 'EDPB audit list' })
    await tracking.repo.insertVersion(version({ id: 'v1', guidelineId: 'g', createdAt: '2026-12-01T00:00:00Z' }))
    await tracking.repo.insertVersion(version({ id: 'v2', guidelineId: 'h', createdAt: '2026-12-20T00:00:00Z' }))
    await w.runDue()
    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0][0].since).toBe('2022-03-14')
    expect(told().map((n) => n.guidelineId)).toEqual(['g'])
    later(7)
    search.mockResolvedValue({ edition: 'Version 3.0', publishedOn: '2026-10-01', sourceUrl: 'https://news.test/v3', summary: 'Version 3.0.' })
    await fresh().runDue()
    expect(told().filter((n) => n.body.includes('Version 3.0')).map((n) => n.guidelineId).sort()).toEqual(['g', 'h'])
  })
  it('tells once, and notes the same find again the next week', async () => {
    printed = { v1: FIRST }
    search.mockResolvedValue(V2_FIND)
    const w = watch({ g: EDPB })
    await tracking.repo.insertVersion(version({ createdAt: '2026-12-01T00:00:00Z' }))
    await w.runDue()
    later(7)
    await fresh().runDue()
    expect(told()).toHaveLength(1)
    expect(tracking.checks.filter((c) => c.status === 'new_version')).toHaveLength(2)
  })
})
