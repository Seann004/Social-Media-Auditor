import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTracker, type Tracker, type Trouble } from '../../../../src/features/guidelineTracking/tracker.js'
import type { GuidelineVersion } from '../../../../src/features/guidelineTracking/repository.js'
import { WebsiteError, type OpenedUrl, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const G = 'g-1'
const FILE = 'https://regulator.test/code.pdf'
const PAGE = 'https://regulator.test/codes'
const code = (verb: string) => buildPdf([textPage([`1.1 Services ${verb} verify the age of each user.`, '', '1.2 Accounts of children are private.'])])
const [V1, V2, V0] = [code('should'), code('must'), code('may')]

let memory: MemoryTracking
let pages: Map<string, () => OpenedUrl>
let now: Date
let tracker: Tracker
let found: GuidelineVersion[]
let troubles: Trouble[]

const fails = (problem: 'refused' | 'unreachable' | 'other') => () => { throw new WebsiteError(`It went wrong (${problem}).`, problem) }
const web: WebReader = {
  open: async (url) => (pages.get(url) ?? fails('other'))(),
  printPage: async () => { throw new Error('not used') },
}
const pdfAt = (bytes: Buffer, archivedAt?: string) => pages.set(FILE, () => ({ kind: 'pdf', url: FILE, bytes, ...(archivedAt ? { archivedAt } : {}) }))
const track = (over = {}) => tracker.track(G, { url: FILE, mode: 'file', frequency: 'weekly', ...over }, 'admin-1')
const later = (iso: string) => { now = new Date(iso) }

beforeEach(() => {
  memory = createMemoryTracking({ [G]: 'Child Safety Code' })
  pages = new Map()
  now = new Date('2026-12-14T08:00:00.000Z')
  found = []
  troubles = []
  tracker = createTracker({
    repo: memory.repo, files: memory.files, web, now: () => now,
    events: { newVersion: (v) => found.push(v), trouble: (t) => troubles.push(t) },
  })
  pdfAt(V1)
})

describe('copies from the Internet Archive', () => {
  it('saves the first one as an archive copy, with its day', async () => {
    pdfAt(V1, '2026-12-01T10:00:00.000Z')
    const check = await track()
    expect(check).toMatchObject({ status: 'first_version', detail: expect.stringMatching(/Internet Archive.*1 December 2026/) })
    expect((await tracker.state(G)).versions[0]).toMatchObject({ origin: 'archive', archivedAt: '2026-12-01T10:00:00.000Z' })
  })

  it('saves a newer copy as a new version', async () => {
    await track()
    later('2027-01-20T08:00:00.000Z')
    pdfAt(V2, '2027-01-10T08:00:00.000Z')
    expect(await tracker.check(G, 'schedule')).toMatchObject({ status: 'new_version', detail: expect.stringMatching(/Internet Archive/) })
    expect((await tracker.state(G)).versions[0]).toMatchObject({ versionNo: 2, origin: 'archive' })
    expect(troubles).toEqual([])
  })

  it('does not take an old copy for a new edition', async () => {
    await track()
    pdfAt(V0, '2025-05-01T08:00:00.000Z')
    const check = await tracker.check(G, 'schedule')
    expect(check).toMatchObject({ status: 'failed', detail: expect.stringMatching(/older than/i) })
    expect(memory.versions.size).toBe(1)
    expect(troubles).toEqual([expect.objectContaining({ guidelineId: G, url: FILE, problem: 'refused' })])
  })

  it('is content with a recent copy that is the same, and asks for a look when the copy is old', async () => {
    await track()
    pdfAt(V1, '2026-12-01T08:00:00.000Z')
    expect((await tracker.check(G, 'schedule')).status).toBe('unchanged')
    expect(troubles).toEqual([])
    pdfAt(V1, '2026-06-01T08:00:00.000Z')
    expect(await tracker.check(G, 'schedule')).toMatchObject({ status: 'unchanged', detail: expect.stringMatching(/1 June 2026/) })
    expect(troubles).toEqual([expect.objectContaining({ problem: 'refused' })])
  })

  it('judges the age of an archived page, also when its document still opens', async () => {
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Codes', documents: [{ url: FILE, label: 'Code' }] }))
    await track({ url: PAGE, mode: 'link', documentUrl: FILE })
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Codes', documents: [{ url: FILE, label: 'Code' }], archivedAt: '2026-01-01T00:00:00.000Z' }))
    expect((await tracker.check(G, 'schedule')).status).toBe('unchanged')
    expect(troubles).toHaveLength(1)
  })
})

describe('tracking a website that was just found to refuse', () => {
  let visits: number
  beforeEach(() => {
    visits = 0
    pages.set(FILE, () => { visits += 1; return fails('refused')() })
  })
  const anyway = (over = {}) => track({ evenIfBlocked: true, ...over })

  it('is saved at once, without knocking on the same door again', async () => {
    expect((await tracker.preview(G, FILE)).kind).toBe('blocked')
    expect(await anyway()).toMatchObject({ status: 'failed', detail: 'It went wrong (refused).' })
    expect(visits).toBe(1)
    expect((await tracker.state(G)).source).toMatchObject({ url: FILE, nextCheckAt: '2026-12-15T08:00:00.000Z' })
  })

  it('visits it when that was a while ago, or was about another address', async () => {
    await tracker.preview(G, FILE)
    later('2026-12-14T08:20:00.000Z')
    await anyway()
    expect(visits).toBe(2)
    await tracker.preview(G, FILE)
    pages.set(PAGE, fails('refused'))
    await anyway({ url: PAGE })
    await anyway()
    expect(visits).toBe(4)
  })
})

describe('when the archive is only busy', () => {
  const HOUR = 3_600_000
  const isBusy = () => { throw new WebsiteError('The website refused it. The archive is too busy right now.', 'refused', HOUR) }

  it('tries again in an hour before it asks anybody to look, then goes on once a day', async () => {
    await track()
    pages.set(FILE, isBusy)
    await tracker.check(G, 'schedule')
    expect((await tracker.state(G)).source?.nextCheckAt).toBe('2026-12-14T09:00:00.000Z')
    expect(troubles).toEqual([])
    later('2026-12-14T09:00:00.000Z')
    await tracker.check(G, 'schedule')
    expect((await tracker.state(G)).source?.nextCheckAt).toBe('2026-12-15T09:00:00.000Z')
    expect(troubles).toEqual([expect.objectContaining({ problem: 'refused' })])
  })

  it('does so from the start, but never on its own when an admin checks by hand', async () => {
    pages.set(FILE, isBusy)
    await track({ evenIfBlocked: true })
    expect((await tracker.state(G)).source?.nextCheckAt).toBe('2026-12-14T09:00:00.000Z')
    await track({ evenIfBlocked: true, frequency: 'manual' })
    expect((await tracker.state(G)).source?.nextCheckAt).toBeNull()
  })
})

describe('what an old copy must not undo', () => {
  const OLDER = 'https://regulator.test/code-2024.pdf'
  const listing = (urls: string[], archivedAt?: string) => () => ({ kind: 'page' as const, url: PAGE, title: 'Codes', documents: urls.map((url) => ({ url, label: 'Child Safety Code' })), ...(archivedAt ? { archivedAt } : {}) })

  it('goes on following the newest document after a visit to an old copy of the page', async () => {
    pages.set(OLDER, () => ({ kind: 'pdf', url: OLDER, bytes: V1 }))
    pdfAt(V2)
    pages.set(PAGE, listing([OLDER]))
    await track({ url: PAGE, mode: 'link', documentUrl: OLDER })
    pages.set(PAGE, listing([OLDER, FILE]))
    expect((await tracker.check(G, 'schedule')).status).toBe('new_version')
    pages.set(PAGE, listing([OLDER], '2026-12-01T00:00:00.000Z'))
    await tracker.check(G, 'schedule')
    expect((await tracker.state(G)).source).toMatchObject({ documentUrl: FILE })
    pages.set(PAGE, listing([OLDER, FILE]))
    expect((await tracker.check(G, 'schedule')).status).toBe('unchanged')
    expect(memory.versions.size).toBe(2)
  })
})

describe('an edition that was uploaded by hand first', () => {
  it('is not saved again when the website publishes it', async () => {
    await track()
    const uploaded = await tracker.upload(G, { bytes: V2, fileName: 'new.pdf', label: null }, 'admin-1')
    pdfAt(V2)
    expect(await tracker.check(G, 'schedule')).toMatchObject({ status: 'unchanged', versionId: uploaded.id })
    expect(memory.versions.size).toBe(2)
    expect(found.map((v) => v.id)).toEqual([uploaded.id])
  })
  it('does not hide that the website went back to an earlier edition', async () => {
    await track()
    pdfAt(V2)
    await tracker.check(G, 'schedule')
    pdfAt(V1)
    expect((await tracker.check(G, 'schedule')).status).toBe('new_version')
  })
})

describe('a website that only did not answer', () => {
  const slow = (archivedAt: string) => pages.set(FILE, () => ({ kind: 'pdf', url: FILE, bytes: V1, archivedAt, because: 'unreachable' }))
  it('is not called a refusal, and one bad moment sends no reminder', async () => {
    await track()
    slow('2026-06-01T08:00:00.000Z')
    expect(await tracker.check(G, 'schedule')).toMatchObject({ status: 'unchanged', detail: expect.stringMatching(/did not answer.*1 June 2026/) })
    expect(troubles).toEqual([])
    await tracker.check(G, 'schedule')
    expect(troubles).toEqual([expect.objectContaining({ problem: 'failing' })])
  })
})

describe('a website that keeps the app out', () => {
  it('keeps what is known of its documents when the same tracking is saved again', async () => {
    const links = [{ url: FILE, label: 'Code' }, { url: 'https://regulator.test/fees.pdf', label: 'Fees' }]
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Codes', documents: links }))
    await track({ url: PAGE, mode: 'link', documentUrl: FILE })
    const before = (await tracker.state(G)).source!
    pages.set(PAGE, fails('unreachable'))
    await track({ url: PAGE, mode: 'link', documentUrl: FILE, frequency: 'daily', evenIfBlocked: true })
    expect((await tracker.state(G)).source).toMatchObject({ frequency: 'daily', documentLabel: 'Code', knownUrls: before.knownUrls })
  })

  it('is shown as blocked before tracking starts, and can be tracked for the reminders', async () => {
    pages.set(FILE, fails('refused'))
    expect(await tracker.preview(G, FILE)).toEqual({ kind: 'blocked', url: FILE, reason: 'It went wrong (refused).' })
    await expect(track()).rejects.toThrow(/refused/)
    expect(await track({ evenIfBlocked: true })).toMatchObject({ status: 'failed' })
    expect(await tracker.state(G)).toMatchObject({ source: { url: FILE, lastStatus: 'failed', nextCheckAt: '2026-12-15T08:00:00.000Z' }, versions: [] })
    expect(troubles).toEqual([])
    later('2026-12-15T08:00:00.000Z')
    await tracker.runDue()
    expect(troubles).toEqual([{ guidelineId: G, url: FILE, problem: 'refused', reason: 'It went wrong (refused).' }])
  })

  it('is tracked, and says why, when its only copy is older than the version uploaded here', async () => {
    await tracker.upload(G, { bytes: V2, fileName: 'code.pdf', label: null }, 'admin-1')
    pdfAt(V0, '2025-05-01T08:00:00.000Z')
    expect(await track()).toMatchObject({ status: 'failed', detail: expect.stringMatching(/older than/i) })
    expect(await tracker.state(G)).toMatchObject({
      source: { url: FILE, lastStatus: 'failed', lastDetail: expect.stringMatching(/older than/i), nextCheckAt: '2026-12-15T08:00:00.000Z' },
      versions: [{ versionNo: 1, origin: 'upload' }],
    })
  })

  it('asks for the document when the address turns out to be a page', async () => {
    pages.set(PAGE, fails('refused'))
    await track({ url: PAGE, evenIfBlocked: true })
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Codes', documents: [{ url: FILE, label: 'Code' }] }))
    expect(await tracker.check(G, 'schedule')).toMatchObject({ status: 'failed', detail: expect.stringMatching(/web page, not a PDF.*choose the document/i) })
    expect(troubles).toEqual([expect.objectContaining({ problem: 'failing' })])
  })

  it('still does not track an address that is simply wrong', async () => {
    pages.set(FILE, fails('other'))
    await expect(track({ evenIfBlocked: true })).rejects.toThrow()
    await expect(tracker.preview(G, FILE)).rejects.toThrow()
  })
})

describe('other failures', () => {
  it('are reported when they happen twice in a row, not for one bad moment', async () => {
    await track()
    pages.set(FILE, fails('unreachable'))
    await tracker.check(G, 'schedule')
    expect(troubles).toEqual([])
    await tracker.check(G, 'schedule')
    expect(troubles).toEqual([expect.objectContaining({ problem: 'failing' })])
  })
})

describe('a document that cannot be saved', () => {
  it('leaves the tracking in place with a failed check, like any later check', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    memory.files.save = async () => { throw new Error('storage is down') }
    expect(await track()).toMatchObject({ status: 'failed', detail: expect.stringMatching(/Something went wrong/) })
    expect((await tracker.state(G)).source).toMatchObject({ url: FILE, lastStatus: 'failed', nextCheckAt: '2026-12-15T08:00:00.000Z' })
    quiet.mockRestore()
  })
})

describe('what follows a new version', () => {
  it('is asked for once per new version, and not for the first or for an earlier edition', async () => {
    await track()
    expect(found).toEqual([])
    pdfAt(V2)
    await tracker.check(G, 'manual')
    expect(found).toEqual([expect.objectContaining({ versionNo: 2, followedUpAt: null })])
    await tracker.upload(G, { bytes: V0, fileName: 'old.pdf', label: null, placement: 'oldest' }, null)
    expect(found).toHaveLength(1)
    expect([...memory.versions.values()].filter((v) => v.followedUpAt === null)).toHaveLength(1)
  })

  it('also follows an uploaded new version', async () => {
    await track()
    await tracker.upload(G, { bytes: V2, fileName: 'new.pdf', label: null }, 'admin-1')
    expect(found).toEqual([expect.objectContaining({ origin: 'upload', createdBy: 'admin-1' })])
  })

  it('never lets a listener spoil the check', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    tracker = createTracker({ repo: memory.repo, files: memory.files, web, now: () => now, events: { newVersion: () => { throw new Error('boom') }, trouble: () => {} } })
    await track()
    pdfAt(V2)
    expect((await tracker.check(G, 'manual')).status).toBe('new_version')
    expect(errors).toHaveBeenCalled()
    errors.mockRestore()
  })
})
