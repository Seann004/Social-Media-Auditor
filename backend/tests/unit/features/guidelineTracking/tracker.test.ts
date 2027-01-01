import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTracker, TrackingError, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { WebsiteError, type OpenedUrl, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const G = 'g-1'
const PAGE = 'https://regulator.test/codes'
const FILE_1 = 'https://regulator.test/files/child_safety_code_2024.pdf'
const FILE_2 = 'https://regulator.test/files/child_safety_code_2025.pdf'
const code = (verb: string, extra: string[] = []) => buildPdf([textPage(['Child Safety Code, Version 1.0', '', `1.1 Services ${verb} verify the age of each user.`, '', '1.2 Accounts of children are private.', ...extra])])
const V1 = code('should')
const V2 = code('must')

let memory: MemoryTracking
let pages: Map<string, () => OpenedUrl | Promise<OpenedUrl>>
let printed: Buffer
let now: Date
let tracker: Tracker

const pdfAt = (url: string, bytes: Buffer) => pages.set(url, () => ({ kind: 'pdf', url, bytes }))
const listing = (...urls: string[]) =>
  pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Codes', documents: urls.map((url) => ({ url, label: 'Child safety code' })) }))

const web: WebReader = {
  open: async (url) => {
    const reply = pages.get(url)
    if (!reply) throw new WebsiteError('The website answered with an error (HTTP 404).')
    return reply()
  },
  printPage: async (url) => ({ url, title: 'Online code', bytes: printed }),
}
const makeTracker = () => createTracker({ repo: memory.repo, files: memory.files, web, now: () => now })

beforeEach(() => {
  memory = createMemoryTracking({ [G]: 'Child Safety Code' })
  pages = new Map()
  printed = V1
  now = new Date('2026-12-14T08:00:00.000Z')
  tracker = makeTracker()
  pdfAt(FILE_1, V1)
  pdfAt(FILE_2, V2)
  listing(FILE_1)
})

/** The admin uses the one PDF that waits. */
const accept = async () => tracker.useFound(G, (await tracker.foundPdfs(G)).find((row) => row.status === 'waiting')!.id, 'newest', 'admin-1')
const track = (over = {}) => tracker.track(G, { url: PAGE, mode: 'link', documentUrl: FILE_1, frequency: 'weekly', ...over }, 'admin-1')

describe('track', () => {
  it('saves the first version and plans the next check', async () => {
    const check = await track()
    expect(check.status).toBe('first_version')
    const state = await tracker.state(G)
    expect(state.versions).toHaveLength(1)
    expect(state.versions[0]).toMatchObject({ versionNo: 1, origin: 'website', sourceUrl: FILE_1, label: 'Edition 1.0', changeCounts: null, pageCount: 1 })
    expect(state.source).toMatchObject({ mode: 'link', documentUrl: FILE_1, documentLabel: 'Child safety code', lastStatus: 'first_version', nextCheckAt: '2026-12-21T08:00:00.000Z' })
    expect([...memory.documents.values()][0].equals(V1)).toBe(true)
  })

  it('opens the page once and the document once', async () => {
    const visits: string[] = []
    const counted = (url: string) => { const reply = pages.get(url)!; pages.set(url, () => { visits.push(url); return reply() }) }
    counted(PAGE)
    counted(FILE_1)
    await track()
    expect(visits).toEqual([PAGE, FILE_1])
  })

  it('follows a PDF address, or a web page that is the guideline itself', async () => {
    await track({ url: FILE_1, mode: 'file', documentUrl: undefined, frequency: 'manual' })
    expect((await tracker.state(G)).source).toMatchObject({ mode: 'file', nextCheckAt: null })
    memory.versions.clear()
    expect((await track({ mode: 'page', documentUrl: undefined })).status).toBe('first_version')
  })

  it('saves nothing when the first visit fails', async () => {
    await expect(track({ url: 'https://regulator.test/gone', mode: 'file' })).rejects.toThrow(/404/)
    expect(await tracker.state(G)).toMatchObject({ source: null, versions: [] })
  })

  it('refuses an unknown guideline, and a document the page does not list', async () => {
    await expect(tracker.track('nope', { url: PAGE, mode: 'page', frequency: 'weekly' }, null)).rejects.toMatchObject({ status: 404 })
    await expect(track({ documentUrl: 'https://regulator.test/other.pdf' })).rejects.toBeInstanceOf(TrackingError)
  })
})

describe('check', () => {
  it('says unchanged when the text is the same, also in a new file', async () => {
    await track()
    pdfAt(FILE_1, buildPdf([textPage(['Child Safety Code, Version 1.0', '', '1.1 Services should verify', 'the age of each user.', '', '1.2 Accounts of children are private.'])]))
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
    expect((await tracker.state(G)).versions).toHaveLength(1)
    expect((await tracker.state(G)).checks.map((c) => c.status)).toEqual(['unchanged', 'first_version'])
  })

  it('saves nothing when the file changed, until an admin uses it, and counts the changes then', async () => {
    const first = (await track()).versionId
    pdfAt(FILE_1, V2)
    expect(await tracker.check(G, 'manual')).toMatchObject({ status: 'unchanged', trigger: 'manual', versionId: first, detail: 'A changed file waits for your decision.' })
    expect((await tracker.state(G)).versions).toHaveLength(1)
    await accept()
    expect((await tracker.state(G)).versions[0]).toMatchObject({ versionNo: 2, changeCounts: { added: 0, removed: 0, modified: 1, moved: 0 } })
  })

  it('keeps version numbers out of the log, because they change when an earlier edition is added', async () => {
    await track()
    await tracker.check(G, 'manual')
    pdfAt(FILE_1, V2)
    await tracker.check(G, 'manual')
    const { checks, source } = await tracker.state(G)
    for (const detail of [...checks.map((c) => c.detail), source?.lastDetail]) expect(detail).not.toMatch(/\d/)
  })

  it('offers a new edition at another address, and follows it once an admin uses it', async () => {
    await track()
    listing(FILE_2, FILE_1)
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
    const [offered] = await tracker.foundPdfs(G)
    expect(offered).toMatchObject({ url: FILE_2, status: 'waiting' })
    await tracker.useFound(G, offered.id, 'newest', 'admin-1')
    const state = await tracker.state(G)
    expect(state.source).toMatchObject({ documentUrl: FILE_2 })
    expect(state.versions[0].sourceUrl).toBe(FILE_2)
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
  })

  it('records a failure without touching the versions, and tries again at the next check', async () => {
    await track()
    listing('https://regulator.test/press-release.pdf')
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Codes', documents: [{ url: 'https://regulator.test/press.pdf', label: 'Press' }] }))
    const check = await tracker.check(G, 'manual')
    expect(check).toMatchObject({ status: 'failed' })
    expect(check.detail).toMatch(/no longer links/i)
    expect((await tracker.state(G)).versions).toHaveLength(1)
    expect((await tracker.state(G)).source?.nextCheckAt).not.toBeNull()
  })

  it('tries a failed check again the next day, also when it runs once a month', async () => {
    await track({ frequency: 'monthly' })
    pages.delete(PAGE)
    now = new Date('2027-01-13T08:00:00.000Z')
    await tracker.runDue()
    expect((await tracker.state(G)).source).toMatchObject({ lastStatus: 'failed', nextCheckAt: '2027-01-14T08:00:00.000Z' })
    listing(FILE_1)
    now = new Date('2027-01-14T08:00:00.000Z')
    await tracker.runDue()
    expect((await tracker.state(G)).source).toMatchObject({ lastStatus: 'unchanged', nextCheckAt: '2027-02-13T08:00:00.000Z' })
  })

  it('plans no check after a failure when checks are only done by hand', async () => {
    await track({ frequency: 'manual' })
    pages.delete(PAGE)
    await tracker.check(G, 'manual')
    expect((await tracker.state(G)).source?.nextCheckAt).toBeNull()
  })

  it('fails the check when the document has no readable text', async () => {
    await track()
    pdfAt(FILE_1, buildPdf([[]]))
    expect(await tracker.check(G, 'manual')).toMatchObject({ status: 'failed', detail: expect.stringMatching(/scan/i) })
  })

  it('refuses a second check of the same guideline while one is running', async () => {
    await track()
    let release = () => {}
    pages.set(FILE_1, () => new Promise((resolve) => { release = () => resolve({ kind: 'pdf', url: FILE_1, bytes: V1 }) }))
    const first = tracker.check(G, 'manual')
    await vi.waitFor(() => expect(tracker.check(G, 'manual')).rejects.toMatchObject({ status: 409 }))
    await vi.waitFor(() => { release(); return expect(Promise.race([first, Promise.reject(new Error('waiting'))])).resolves.toMatchObject({ status: 'unchanged' }) })
  })

  it('saves nothing when tracking is stopped while a check is running', async () => {
    await track()
    pages.set(FILE_1, async () => { await tracker.untrack(G); return { kind: 'pdf', url: FILE_1, bytes: V2 } })
    await expect(tracker.check(G, 'manual')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/stopped/i) })
    const state = await tracker.state(G)
    expect(state.versions).toHaveLength(1)
    expect(state.checks).toHaveLength(1)
    expect(memory.documents.size).toBe(1)
  })

  it('refuses to check a guideline that is not tracked', async () => {
    await expect(tracker.check(G, 'manual')).rejects.toMatchObject({ status: 409 })
  })
})

describe('runDue', () => {
  it('checks what is due, once, and nothing else', async () => {
    await track()
    expect(await tracker.runDue()).toBe(0)
    now = new Date('2026-12-21T08:00:01.000Z')
    pdfAt(FILE_1, V2)
    expect(await tracker.runDue()).toBe(1)
    const state = await tracker.state(G)
    expect(state.checks[0]).toMatchObject({ trigger: 'schedule', status: 'unchanged', detail: expect.stringContaining('waits for your decision') })
    expect(state.versions).toHaveLength(1)
    expect(state.source?.nextCheckAt).toBe('2026-12-28T08:00:01.000Z')
    expect(await tracker.runDue()).toBe(0)
  })

  it('goes on with the next guideline when one cannot be checked at all', async () => {
    const G2 = 'g-2'
    memory = createMemoryTracking({ [G]: 'Child Safety Code', [G2]: 'Other Code' })
    tracker = makeTracker()
    await track()
    await tracker.track(G2, { url: FILE_2, mode: 'file', frequency: 'weekly' }, null)
    now = new Date('2026-12-21T08:00:01.000Z')
    const { addCheck } = memory.repo
    memory.repo.addCheck = async (check) => { if (check.guidelineId === G) throw new Error('database hiccup'); return addCheck(check) }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await tracker.runDue()).toBe(1)
    expect(errors).toHaveBeenCalled()
    errors.mockRestore()
    expect((await tracker.state(G2)).checks[0]).toMatchObject({ trigger: 'schedule', status: 'unchanged' })
  })

  it('does a check again that was cut off by a restart', async () => {
    await track({ frequency: 'monthly' })
    now = new Date('2027-01-13T08:00:00.000Z')
    pages.set(PAGE, () => new Promise(() => {}))
    void tracker.runDue()
    await vi.waitFor(async () => expect((await tracker.state(G)).source?.nextCheckAt).toBe('2027-01-13T09:00:00.000Z'))
    listing(FILE_1)
    now = new Date('2027-01-13T09:00:00.000Z')
    expect(await makeTracker().runDue()).toBe(1)
    expect((await tracker.state(G)).source?.nextCheckAt).toBe('2027-02-12T09:00:00.000Z')
  })

  it('leaves a check another server took', async () => {
    await track()
    now = new Date('2027-01-01T00:00:00.000Z')
    memory.repo.claim = async () => false
    expect(await tracker.runDue()).toBe(0)
  })
})

describe('upload', () => {
  it('adds a version and refuses the same text twice', async () => {
    const v = await tracker.upload(G, { bytes: V1, fileName: 'code.pdf', label: 'First edition' }, 'admin-1')
    expect(v).toMatchObject({ versionNo: 1, origin: 'upload', label: 'First edition', fileName: 'code.pdf', createdBy: 'admin-1' })
    await expect(tracker.upload(G, { bytes: V1, fileName: 'again.pdf', label: null }, null)).rejects.toMatchObject({ status: 409 })
    expect((await tracker.upload(G, { bytes: V2, fileName: 'v2.pdf', label: null }, null)).changeCounts?.modified).toBe(1)
  })

  it('puts an earlier edition before the others, so the website version counts as the newer one', async () => {
    pdfAt(FILE_1, V2)
    await track()
    const older = await tracker.upload(G, { bytes: V1, fileName: '2024.pdf', label: '2024', placement: 'oldest' }, null)
    expect(older).toMatchObject({ versionNo: 1, changeCounts: null })
    const { versions } = await tracker.state(G)
    expect(versions.map((v) => [v.versionNo, v.origin, v.changeCounts?.modified ?? null])).toEqual([[2, 'website', 1], [1, 'upload', null]])
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
    expect((await tracker.overview())[0].unreviewed).toBe(false)
  })

  it('still compares the website with its own last version after a newer upload', async () => {
    await track()
    await tracker.upload(G, { bytes: V2, fileName: 'draft.pdf', label: 'Draft' }, null)
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
  })

  it('explains a file it cannot read', async () => {
    await expect(tracker.upload(G, { bytes: Buffer.from('nope'), fileName: 'x.pdf', label: null }, null)).rejects.toMatchObject({ status: 400 })
  })

  it('compares the website with an uploaded version when tracking starts later', async () => {
    await tracker.upload(G, { bytes: V1, fileName: 'v1.pdf', label: null }, null)
    pdfAt(FILE_1, V2)
    expect((await track()).status).toBe('new_version')
  })
})

describe('versions', () => {
  const addThree = async () => {
    const ids: string[] = []
    for (const bytes of [V1, V2, code('must', ['', '1.3 Reports are answered within a day.'])]) ids.push((await tracker.upload(G, { bytes, fileName: 'v.pdf', label: null }, null)).id)
    return ids
  }

  it('compares any two versions', async () => {
    const [a, , c] = await addThree()
    const result = await tracker.compare(G, a, c)
    expect(result.before.id).toBe(a)
    expect(result.after.id).toBe(c)
    expect(result.counts).toEqual({ added: 1, removed: 0, modified: 1, moved: 0 })
  })

  it('does not hand out a version of another guideline', async () => {
    const [a, b] = await addThree()
    await expect(tracker.compare('other', a, b)).rejects.toMatchObject({ status: 404 })
    await expect(tracker.file('other', a)).rejects.toMatchObject({ status: 404 })
  })

  it('deletes a version with its file, and counts the next one against the one before', async () => {
    const [, b] = await addThree()
    await tracker.removeVersion(G, b)
    const { versions } = await tracker.state(G)
    expect(versions.map((v) => v.versionNo)).toEqual([3, 1])
    expect(versions[0].changeCounts).toEqual({ added: 1, removed: 0, modified: 1, moved: 0 })
    expect(memory.documents.size).toBe(2)
  })

  it('marks a version as reviewed and renames it', async () => {
    const [a] = await addThree()
    await tracker.editVersion(G, a, { reviewed: true, label: 'Baseline' })
    const version = (await tracker.state(G)).versions.at(-1)
    expect(version).toMatchObject({ label: 'Baseline', reviewedAt: now.toISOString() })
  })

  it('keeps the versions when tracking stops, and removes everything with the guideline', async () => {
    await track()
    await tracker.untrack(G)
    expect(await tracker.state(G)).toMatchObject({ source: null, versions: [{ versionNo: 1 }] })
    await tracker.forget(G)
    expect(memory.versions.size).toBe(0)
    expect(memory.documents.size).toBe(0)
  })

  it('removes the files of a guideline whose rows went with it', async () => {
    await track()
    // The database deletes the rows itself when the guideline goes.
    memory.sources.clear()
    memory.versions.clear()
    memory.documents.set('g-10/other.pdf', V1)
    await tracker.forget(G)
    expect([...memory.documents.keys()]).toEqual(['g-10/other.pdf'])
  })

  it('still counts a version as deleted when its file or the next count cannot be updated', async () => {
    const [, b] = await addThree()
    memory.files.remove = async () => { throw new Error('storage down') }
    memory.repo.patchVersion = async () => { throw new Error('database hiccup') }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await tracker.removeVersion(G, b)
    expect(errors).toHaveBeenCalledTimes(2)
    errors.mockRestore()
    expect(memory.versions.has(b)).toBe(false)
  })

  it('sums up each guideline for the library', async () => {
    await track()
    pdfAt(FILE_1, V2)
    await tracker.check(G, 'manual')
    expect(await tracker.overview()).toEqual([{
      guidelineId: G, versionCount: 1, latestVersionNo: 1, latestLabel: 'Edition 1.0', tracked: true, url: (await tracker.state(G)).source!.url, frequency: 'weekly', nextCheckAt: (await tracker.state(G)).source!.nextCheckAt,
      lastStatus: 'unchanged', lastDetail: expect.stringContaining('waits for your decision'), lastCheckedAt: now.toISOString(), unreviewed: false, waitingPdfs: 1,
    }])
  })
})

describe('preview', () => {
  it('suggests the document whose name is most like the guideline', async () => {
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Codes', documents: [{ url: 'https://regulator.test/fees.pdf', label: 'Fees' }, { url: FILE_1, label: 'Child safety code' }] }))
    expect(await tracker.preview(G, PAGE)).toEqual({ kind: 'page', url: PAGE, title: 'Codes', documents: expect.any(Array), suggestedUrl: FILE_1, unopened: 0 })
    expect(await tracker.preview(G, FILE_1)).toEqual({ kind: 'pdf', url: FILE_1, pageCount: 1 })
  })

  it('goes by the official title of a guideline that the app knows', async () => {
    const final = { url: 'https://regulator.test/edpb_deceptive_design_patterns_in_social_media_platform_interfaces_v2.pdf', label: 'Guidelines 03/2022 - Version 2.0' }
    const draft = { url: 'https://regulator.test/edpb_dark_patterns_in_social_media.pdf', label: 'edpb_dark_patterns_in_social_media.pdf' }
    memory = createMemoryTracking({ [G]: 'EDPB_audit_checklist_v3' })
    tracker = makeTracker()
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Guidelines', documents: [draft, final] }))
    expect(await tracker.preview(G, PAGE)).toMatchObject({ suggestedUrl: final.url })
  })

  it.each([
    ['1.2 Malaysian Online Safety Act (ONSA)-Child Protection Code', 'ONSA-Child-Protection-Code_1.pdf'],
    ['Risk Mitigation Code', 'ONSA-Risk-Mitigation-Code_1.pdf'],
  ])('finds %s between the Act and the regulations on the same page', async (name, file) => {
    const doc = (fileName: string, label: string) => ({ url: `https://regulator.test/${fileName}`, label })
    const documents = [
      doc('Online-Safety-Act-2025-Act-866-1.pdf', 'ONLINE SAFETY ACT 2025 \u2013 ONSA'),
      doc('PUA-244_2026-ONSA-OSP-Regs.pdf', 'ONLINE SAFETY (ONLINE SAFETY PLAN) REGULATIONS 2026'),
      doc('ONSA-Child-Protection-Code_1.pdf', 'Child Protection Code (CPC)'),
      doc('ONSA-Risk-Mitigation-Code_1.pdf', 'Risk Mitigation Code (RMC)'),
    ]
    memory = createMemoryTracking({ [G]: name })
    tracker = makeTracker()
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Codes', documents }))
    expect(await tracker.preview(G, PAGE)).toMatchObject({ suggestedUrl: `https://regulator.test/${file}` })
  })
})
