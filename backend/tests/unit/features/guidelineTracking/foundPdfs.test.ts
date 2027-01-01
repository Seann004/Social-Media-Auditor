import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentLink } from '../../../../src/features/guidelineTracking/documentLinks.js'
import type { FoundPdf } from '../../../../src/features/guidelineTracking/foundPdfRepository.js'
import { createTracker, type FoundNews, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { WebsiteError, type OpenedUrl, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const G = 'g-1'
const SITE = 'https://regulator.test'
const PAGE = `${SITE}/deceptive-design`
const doc = (name: string, label: string): DocumentLink => ({ url: `${SITE}/files/${name}.pdf`, label })
const TRACKED = doc('deceptive_design_guidelines_v2', 'Guidelines on deceptive design, version 2.0')
const V3 = doc('deceptive_design_guidelines_v3', 'Guidelines on deceptive design, version 3.0')
const V1 = doc('deceptive_design_guidelines_v1', 'Guidelines on deceptive design, version 1.0')
const LETTER = doc('reply', 'Feedback on the guidelines')

const GUIDELINE = [
  'Guidelines on deceptive design patterns in social media platform interfaces',
  'Platforms must not use deceptive design patterns when users sign up for an account.',
  'Consent must be as easy to withdraw as it is to give, with the same number of steps.',
  'Privacy settings should be shown clearly and grouped in one place for the user.',
  'Information about data processing must be given in plain and simple language.',
  'Users must be told about a data breach in a way that does not hide its consequences.',
  'Closing an account must not take more steps than opening one did before.',
  'Default settings must protect personal data rather than expose it to other users.',
]
const pdfOf = (...lines: string[]) => buildPdf([textPage(lines)])
const WORDS = 'harbour licence renewal quota vessel inspector permit cargo tariff ledger audit receipt depot officer district'.split(' ')
/** Lines that differ in their words, as those of a real document do. */
const filler = (topic: string, count: number) => Array.from({ length: count }, (_, i) =>
  `Every ${topic} ${WORDS[i % 15]} needs one ${WORDS[(i * 4 + 1) % 15]} before a ${topic} ${WORDS[(i * 7 + 2) % 15]} can file the ${WORDS[Math.floor(i / 15)]} ${WORDS[(i * 11 + 3) % 15]}.`)
const SAME = pdfOf(...GUIDELINE)
const EDITION = pdfOf(...GUIDELINE.slice(0, 7), 'Default settings must protect every child by default.', 'Adopted after public consultation.')
const OTHER = pdfOf('Response to the consultation', 'We ask the authority to go further on enforcement and on fines.', 'We remain available for any further exchange.')
const REWRITE = pdfOf(...GUIDELINE.slice(0, 3), ...filler('design', 5))
const COMPENDIUM = buildPdf([textPage(GUIDELINE), ...['tax', 'fishing', 'mining', 'forestry'].map((topic) => textPage(filler(topic, 15)))])

let memory: MemoryTracking
let pages: Map<string, () => OpenedUrl>
let opened: string[] = []
let news: FoundNews[]
let now: Date
let tracker: Tracker
let printed: Buffer

const web: WebReader = {
  open: async (url) => {
    opened.push(url)
    const reply = pages.get(url)
    if (!reply) throw new WebsiteError('The website answered with an error (HTTP 404).')
    return reply()
  },
  printPage: async () => ({ bytes: printed, title: 'Design' }),
}
const listed = (...documents: DocumentLink[]) => pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Design', documents, links: [] }))
const pdfAt = ({ url }: DocumentLink, bytes: Buffer) => pages.set(url, () => ({ kind: 'pdf', url, bytes }))
const check = () => tracker.check(G, 'manual')
const found = () => tracker.foundPdfs(G)
const rowOf = async ({ url }: DocumentLink) => (await found()).find((r) => r.url === url) as FoundPdf
const versions = async () => (await tracker.state(G)).versions
const source = async () => (await tracker.state(G)).source
const accept = async (link: DocumentLink, as: 'newest' | 'oldest' = 'newest') => tracker.useFound(G, (await rowOf(link)).id, as, 'admin-1')
const WAITS = { status: 'unchanged', detail: expect.stringContaining('A changed file waits for your decision.') }

beforeEach(async () => {
  memory = createMemoryTracking({ [G]: 'Deceptive design' })
  pages = new Map()
  news = []
  now = new Date('2026-12-26T08:00:00.000Z')
  tracker = createTracker({
    repo: memory.repo, files: memory.files, web, now: () => now,
    events: { newVersion: () => undefined, trouble: () => undefined, foundPdfs: (n) => void news.push(n) },
  })
  pdfAt(TRACKED, SAME)
  listed(TRACKED)
  await tracker.track(G, { url: PAGE, mode: 'link', documentUrl: TRACKED.url, frequency: 'weekly' }, 'admin-1')
  opened = []
})

describe('what a check says about each PDF it finds', () => {
  it.each([
    ['likely', V3, EDITION],
    ['older', V1, EDITION],
    ['part', V3, COMPENDIUM],
    ['unsure', V3, REWRITE],
    ['different', LETTER, OTHER],
  ] as const)('%s', async (flag, link, bytes) => {
    listed(TRACKED, link)
    pdfAt(link, bytes)
    expect((await check()).status).toBe('unchanged')
    expect(await rowOf(link)).toMatchObject({ flag, status: 'waiting', label: link.label, share: expect.any(Number), backShare: expect.any(Number), readAt: now.toISOString(), problem: null })
    expect(await versions()).toHaveLength(1)
    expect(await source()).toMatchObject({ documentUrl: TRACKED.url })
  })

  it('never lists the PDF that is tracked', async () => {
    await check()
    expect(await found()).toEqual([])
  })

  it('compares with the saved version that is most alike, not only with the latest', async () => {
    await tracker.upload(G, { bytes: pdfOf(...filler('tax', 10)), fileName: 'other.pdf', label: null, anyway: true }, 'admin-1')
    listed(TRACKED, V3)
    pdfAt(V3, EDITION)
    await check()
    expect(await rowOf(V3)).toMatchObject({ flag: 'likely' })
  })

  it('is not fooled by a short saved version that is inside the PDF as well', async () => {
    await tracker.upload(G, { bytes: pdfOf(...GUIDELINE.slice(0, 1)), fileName: 'title.pdf', label: null, placement: 'oldest', anyway: true }, 'admin-1')
    listed(TRACKED, V3)
    pdfAt(V3, EDITION)
    await check()
    expect(await rowOf(V3)).toMatchObject({ flag: 'likely' })
  })

  it('does not offer a PDF with the text of a saved version', async () => {
    listed(TRACKED, V3)
    pdfAt(V3, SAME)
    await check()
    expect(await rowOf(V3)).toMatchObject({ status: 'used' })
    expect(news).toEqual([])
  })

  it('offers a text once when the page has it at two addresses, and an address once whatever its visit number', async () => {
    const copy = doc('copy', 'Guidelines, printed')
    pdfAt(V3, EDITION)
    pdfAt(copy, EDITION)
    listed(TRACKED, V3, copy)
    await check()
    expect((await found()).filter((r) => r.status === 'waiting').map((r) => r.url)).toEqual([V3.url])
    listed(TRACKED, { ...V3, url: `${V3.url}?v=1797802739784` }, copy)
    await check()
    expect(await found()).toHaveLength(2)
  })
})

describe('how much one check reads', () => {
  const many = Array.from({ length: 12 }, (_, i) => doc(`annex_${i}`, `Annex ${i}`))
  beforeEach(() => many.forEach((d) => pdfAt(d, OTHER)))

  it('lists 12 new PDFs, reads 10, and reads the other 2 at the next check', async () => {
    listed(TRACKED, ...many)
    await check()
    expect(await found()).toHaveLength(12)
    expect((await found()).filter((r) => r.readAt === null)).toHaveLength(2)
    opened = []
    await check()
    expect((await found()).filter((r) => r.readAt === null)).toEqual([])
    expect(opened.filter((u) => u.includes('annex'))).toHaveLength(2)
  })

  it('reads the PDF with the most alike name first', async () => {
    pdfAt(V3, EDITION)
    listed(TRACKED, ...many, V3)
    await check()
    expect(opened.filter((u) => u !== PAGE && u !== TRACKED.url)[0]).toBe(V3.url)
  })

  it('stops after a minute and leaves the rest for the next check', async () => {
    many.forEach((d) => pages.set(d.url, () => { now = new Date(now.getTime() + 25_000); return { kind: 'pdf', url: d.url, bytes: OTHER } }))
    listed(TRACKED, ...many)
    await check()
    expect((await found()).filter((r) => r.readAt !== null)).toHaveLength(3)
  })

  it('says why a PDF could not be read, goes on with the others, and gives up after three checks', async () => {
    const scan = doc('scan', 'Scanned annex')
    pdfAt(scan, buildPdf([[]]))
    pdfAt(V3, EDITION)
    listed(TRACKED, scan, LETTER, V3)
    await check()
    expect(await rowOf(V3)).toMatchObject({ flag: 'likely' })
    expect(await rowOf(LETTER)).toMatchObject({ readAt: null, flag: null, problem: expect.stringMatching(/404/) })
    expect(await rowOf(scan)).toMatchObject({ problem: expect.stringMatching(/scan/i) })
    await check()
    await check()
    opened = []
    await check()
    expect(opened).toEqual([PAGE, TRACKED.url])
  })

  it('reads a PDF that opens at the second try', async () => {
    listed(TRACKED, V3)
    await check()
    pdfAt(V3, EDITION)
    await check()
    expect(await rowOf(V3)).toMatchObject({ flag: 'likely', problem: null })
  })
})

describe('what was on the page before', () => {
  it('is "seen before" and unread, without a notice, when tracking starts and at the first check after this release', async () => {
    listed(TRACKED, LETTER)
    await tracker.track(G, { url: PAGE, mode: 'link', documentUrl: TRACKED.url, frequency: 'weekly' }, 'admin-1')
    expect(await rowOf(LETTER)).toMatchObject({ status: 'seen_before', readAt: null })
    memory.found.clear()
    opened = []
    await check()
    expect(await rowOf(LETTER)).toMatchObject({ status: 'seen_before' })
    expect(opened).toEqual([PAGE, TRACKED.url])
    expect(news).toEqual([])
  })

  it('still offers the possible version that waited for an admin before this release', async () => {
    pdfAt(V3, EDITION)
    listed(TRACKED, V3)
    await memory.repo.patchSource(G, { knownUrls: [TRACKED.url, V3.url], possible: { url: V3.url, label: V3.label, share: 0.3, foundAt: '2026-12-20T08:00:00.000Z' } })
    await check()
    expect(await rowOf(V3)).toMatchObject({ status: 'waiting', flag: 'likely' })
  })

  it('forgets the undecided PDFs of the old page when another address is tracked', async () => {
    listed(TRACKED, V3)
    pdfAt(V3, EDITION)
    await check()
    await tracker.track(G, { url: TRACKED.url, mode: 'file', frequency: 'weekly' }, 'admin-1')
    expect(await found()).toEqual([])
  })
})

describe('the tracked file itself', () => {
  it('is in no list when only the file is new and the text is the same', async () => {
    pdfAt(TRACKED, buildPdf([textPage([...GUIDELINE, ''])]))
    expect(await check()).toMatchObject({ status: 'unchanged', detail: expect.stringContaining('No change') })
    expect(await found()).toEqual([])
  })

  it('is saved at once for a guideline that has no version', async () => {
    memory.versions.clear()
    pdfAt(TRACKED, EDITION)
    expect((await check()).status).toBe('first_version')
    expect(await found()).toEqual([])
  })

  it('is saved at once when an admin chooses it in the tracking settings', async () => {
    pdfAt(TRACKED, EDITION)
    expect((await tracker.track(G, { url: PAGE, mode: 'link', documentUrl: TRACKED.url, frequency: 'weekly' }, 'admin-1')).status).toBe('new_version')
    expect(await versions()).toHaveLength(2)
  })

  it.each([['an alike edition', EDITION, 'likely'], ['another document', OTHER, 'different'], ['a much bigger file with the guideline in it', COMPENDIUM, 'part']] as const)(
    'waits for a decision when it became %s, and says so once', async (_, bytes, flag) => {
      pdfAt(TRACKED, bytes)
      const result = await check()
      expect(result).toMatchObject({ status: 'unchanged', detail: expect.stringContaining('A changed file waits for your decision.') })
      expect(await versions()).toHaveLength(1)
      expect(await rowOf(TRACKED)).toMatchObject({ status: 'waiting', flag })
      expect(news).toHaveLength(1)
      expect((await check()).detail).toContain('A changed file waits for your decision.')
      expect(news).toHaveLength(1)
    })

  it('is one entry with the newest text, and told again, when it changes once more while it waits', async () => {
    pdfAt(TRACKED, EDITION)
    await check()
    pdfAt(TRACKED, REWRITE)
    expect(await check()).toMatchObject(WAITS)
    expect(await found()).toEqual([expect.objectContaining({ url: TRACKED.url, status: 'waiting', flag: 'unsure' })])
    expect(news.map((n) => n.count)).toEqual([1, 1])
  })

  it('asks again when the file changed once more after "Not this document"', async () => {
    pdfAt(TRACKED, OTHER)
    await check()
    await tracker.dismissFound(G, (await rowOf(TRACKED)).id)
    expect((await check()).detail).not.toContain('waits')
    pdfAt(TRACKED, REWRITE)
    await check()
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'waiting', flag: 'unsure' })
  })

  it('has a replacement that waits, also one seen before, when its link is gone: the check says so', async () => {
    listed(TRACKED, V3)
    await tracker.track(G, { url: PAGE, mode: 'link', documentUrl: TRACKED.url, frequency: 'weekly' }, 'admin-1')
    pdfAt(V3, EDITION)
    listed(V3)
    const result = await check()
    expect(result).toMatchObject({ status: 'failed', detail: expect.stringMatching(/no longer links to a document like the one being tracked.*wait for your decision/) })
    expect(await rowOf(V3)).toMatchObject({ status: 'waiting', flag: 'likely' })
    expect(await source()).toMatchObject({ documentUrl: TRACKED.url })
  })

  it('does not come back after its version was deleted, but does when an admin tracks it again', async () => {
    pdfAt(TRACKED, EDITION)
    await check()
    await tracker.removeVersion(G, (await accept(TRACKED)).id)
    expect(await check()).toMatchObject({ status: 'unchanged', detail: expect.stringMatching(/deleted/) })
    expect(await versions()).toHaveLength(1)
    await tracker.track(G, { url: PAGE, mode: 'link', documentUrl: TRACKED.url, frequency: 'weekly' }, 'admin-1')
    expect(await versions()).toHaveLength(2)
  })
})

describe('after a version is deleted', () => {
  it('follows the address of the version before it again', async () => {
    listed(TRACKED, V3)
    pdfAt(V3, EDITION)
    await check()
    const saved = await tracker.useFound(G, (await rowOf(V3)).id, 'newest', 'admin-1')
    await tracker.removeVersion(G, saved.id)
    expect(await source()).toMatchObject({ documentUrl: TRACKED.url, documentLabel: TRACKED.label })
    pdfAt(TRACKED, pdfOf(...GUIDELINE, 'A new last sentence about children was added here.'))
    expect(await check()).toMatchObject(WAITS)
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'waiting', flag: 'likely' })
  })

  it('keeps each text away that was turned down at one address', async () => {
    const third = pdfOf(...GUIDELINE.slice(0, 7), 'Default settings must protect every adult by default.', 'Adopted after a second consultation.')
    for (const bytes of [EDITION, third]) {
      pdfAt(TRACKED, bytes)
      expect(await check()).toMatchObject(WAITS)
      await tracker.removeVersion(G, (await accept(TRACKED)).id)
    }
    for (const bytes of [EDITION, third]) {
      pdfAt(TRACKED, bytes)
      expect((await check()).detail).toMatch(/deleted/)
    }
    expect(await versions()).toHaveLength(1)
  })

  it('keeps an uploaded text away as well', async () => {
    const uploaded = await tracker.upload(G, { bytes: EDITION, fileName: 'v3.pdf', label: null }, 'admin-1')
    await tracker.removeVersion(G, uploaded.id)
    pdfAt(TRACKED, EDITION)
    expect((await check()).detail).toMatch(/deleted/)
  })

  it('offers a turned-down text again after the admin brings it back', async () => {
    pdfAt(TRACKED, OTHER)
    await check()
    const { id } = await rowOf(TRACKED)
    await tracker.dismissFound(G, id)
    await tracker.bringBackFound(G, id)
    expect((await check()).detail).toContain('waits')
  })
})

describe('a changed file that waits', () => {
  it('waits no more when the website has the saved text again', async () => {
    pdfAt(TRACKED, OTHER)
    await check()
    pdfAt(TRACKED, SAME)
    await check()
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'seen_before' })
    pdfAt(TRACKED, OTHER)
    await check()
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'waiting' })
  })

  it('becomes the new version when an admin uses it, and is no news after that', async () => {
    pdfAt(TRACKED, EDITION)
    await check()
    expect(await accept(TRACKED)).toMatchObject({ versionNo: 2, sourceUrl: TRACKED.url, createdBy: 'admin-1' })
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'used' })
    expect(await check()).toMatchObject({ status: 'unchanged', detail: expect.stringContaining('No change') })
    expect(await versions()).toHaveLength(2)
  })

  it('is saved as it is now when it changed again just before the click, and only once', async () => {
    pdfAt(TRACKED, OTHER)
    await check()
    pdfAt(TRACKED, EDITION)
    await accept(TRACKED)
    expect((await check()).detail).toContain('No change')
    expect(await versions()).toHaveLength(2)
  })

  it('is refused when it is the newest version again just before the click', async () => {
    pdfAt(TRACKED, EDITION)
    await check()
    pdfAt(TRACKED, SAME)
    await expect(accept(TRACKED)).rejects.toMatchObject({ status: 409, message: 'This document has the same text as version 1.' })
    expect(await versions()).toHaveLength(1)
  })

  it('can be an earlier edition that the website went back to: as the new version, not as an earlier one', async () => {
    pdfAt(TRACKED, EDITION)
    await check()
    await accept(TRACKED)
    pdfAt(TRACKED, SAME)
    expect(await check()).toMatchObject(WAITS)
    expect(await versions()).toHaveLength(2)
    await expect(accept(TRACKED, 'oldest')).rejects.toMatchObject({ status: 409 })
    expect(await accept(TRACKED)).toMatchObject({ versionNo: 3 })
    expect((await check()).detail).toContain('No change')
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'used' })
  })

  it('is not asked about again once it is saved as an earlier version', async () => {
    pdfAt(TRACKED, EDITION)
    await check()
    await accept(TRACKED, 'oldest')
    expect(await check()).toMatchObject({ status: 'unchanged', detail: 'The file there now is saved as an earlier version.' })
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'used' })
    expect(news).toHaveLength(1)
  })

  it('does not let an old archive copy of a saved text become the new version', async () => {
    pdfAt(TRACKED, EDITION)
    await check()
    await accept(TRACKED)
    pdfAt(TRACKED, REWRITE)
    await check()
    pages.set(TRACKED.url, () => ({ kind: 'pdf', url: TRACKED.url, bytes: SAME, archivedAt: '2026-06-01T00:00:00.000Z', because: 'unreachable' }))
    await expect(accept(TRACKED)).rejects.toMatchObject({ status: 409 })
    expect(await versions()).toHaveLength(2)
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'waiting' })
  })

  it('waits once, without a second notice, when another link of the page gave the same text before', async () => {
    listed(TRACKED, V3)
    pdfAt(V3, EDITION)
    await check()
    pdfAt(TRACKED, EDITION)
    expect(await check()).toMatchObject(WAITS)
    expect((await found()).map((r) => [r.url, r.status])).toEqual([[V3.url, 'seen_before'], [TRACKED.url, 'waiting']])
    expect(news).toHaveLength(1)
  })

  it('is offered when an older version with its text was deleted and a newer one has it', async () => {
    pdfAt(TRACKED, EDITION)
    await check()
    await accept(TRACKED)
    pdfAt(TRACKED, SAME)
    await check()
    await accept(TRACKED)
    await tracker.removeVersion(G, (await versions())[2].id)
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'used' })
    pdfAt(TRACKED, REWRITE)
    await check()
    await accept(TRACKED)
    pdfAt(TRACKED, SAME)
    expect(await check()).toMatchObject(WAITS)
  })

  it('counts for the overview whatever it became, unlike a different document elsewhere on the page', async () => {
    listed(TRACKED, LETTER)
    pdfAt(LETTER, OTHER)
    await check()
    const waiting = async () => (await tracker.overview())[0].waitingPdfs
    expect(await waiting()).toBe(0)
    pdfAt(TRACKED, pdfOf('Annual report of the harbour office', ...filler('harbour', 3)))
    await check()
    expect(await rowOf(TRACKED)).toMatchObject({ status: 'waiting', flag: 'different' })
    expect(await waiting()).toBe(1)
  })

  it('can be saved when the tracked address is a web page', async () => {
    printed = SAME
    pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Design', documents: [], links: [] }))
    await tracker.track(G, { url: PAGE, mode: 'page', frequency: 'weekly' }, 'admin-1')
    printed = EDITION
    expect(await check()).toMatchObject(WAITS)
    const [row] = await found()
    expect(await tracker.useFound(G, row.id, 'newest', 'admin-1')).toMatchObject({ versionNo: 2, sourceUrl: PAGE })
    expect((await check()).status).toBe('unchanged')
  })
})

describe('deciding', () => {
  beforeEach(async () => {
    listed(TRACKED, V3, V1)
    pdfAt(V3, EDITION)
    pdfAt(V1, pdfOf(...GUIDELINE.slice(0, 6)))
    await check()
  })

  it('"Use as new version" saves it and follows that address', async () => {
    const saved = await tracker.useFound(G, (await rowOf(V3)).id, 'newest', 'admin-1')
    expect(saved).toMatchObject({ versionNo: 2, sourceUrl: V3.url, createdBy: 'admin-1', reviewedAt: now.toISOString() })
    expect(await source()).toMatchObject({ documentUrl: V3.url, documentLabel: V3.label })
    expect(await rowOf(V3)).toMatchObject({ status: 'used', decidedAt: now.toISOString() })
    expect((await check()).status).toBe('unchanged')
  })

  it('"Save as earlier version" puts it first and keeps following the same address', async () => {
    expect(await tracker.useFound(G, (await rowOf(V1)).id, 'oldest', 'admin-1')).toMatchObject({ versionNo: 1 })
    expect((await versions()).map((v) => v.sourceUrl)).toEqual([TRACKED.url, V1.url])
    expect(await source()).toMatchObject({ documentUrl: TRACKED.url })
  })

  it('"Not this document" hides it for good, and can be undone', async () => {
    const { id } = await rowOf(V3)
    await tracker.dismissFound(G, id)
    await check()
    expect(await rowOf(V3)).toMatchObject({ status: 'dismissed', decidedAt: now.toISOString() })
    expect(await versions()).toHaveLength(1)
    await tracker.bringBackFound(G, id)
    expect(await rowOf(V3)).toMatchObject({ status: 'waiting', flag: 'likely', decidedAt: null })
  })

  it('saves nothing when the PDF is gone', async () => {
    pages.delete(V3.url)
    await expect(tracker.useFound(G, (await rowOf(V3)).id, 'newest', 'admin-1')).rejects.toThrow(/404/)
    expect(await versions()).toHaveLength(1)
    expect(await rowOf(V3)).toMatchObject({ status: 'waiting' })
  })

  it('refuses a text that is saved already', async () => {
    await tracker.upload(G, { bytes: EDITION, fileName: 'v3.pdf', label: null }, 'admin-1')
    await expect(tracker.useFound(G, (await rowOf(V3)).id, 'newest', 'admin-1')).rejects.toMatchObject({ status: 409, message: 'This document has the same text as version 2.' })
  })

  it('says when an entry does not exist, also for another guideline', async () => {
    const { id } = await rowOf(V3)
    for (const work of [() => tracker.useFound(G, 'nope', 'newest', 'a'), () => tracker.dismissFound(G, 'nope'), () => tracker.bringBackFound('g-2', id)]) {
      await expect(work()).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/does not exist/) })
    }
  })

  it('lets the PDF of a deleted version be brought back', async () => {
    const saved = await tracker.useFound(G, (await rowOf(V3)).id, 'newest', 'admin-1')
    await tracker.removeVersion(G, saved.id)
    expect(await rowOf(V3)).toMatchObject({ status: 'dismissed' })
    await check()
    expect(await versions()).toHaveLength(1)
  })
})

describe('telling the admins', () => {
  it('sends one message per check, with the number and the most alike PDF', async () => {
    listed(TRACKED, V3, V1, LETTER, doc('gone', 'Gone'))
    pdfAt(V3, EDITION)
    pdfAt(V1, REWRITE)
    pdfAt(LETTER, OTHER)
    const result = await check()
    // Not the different document, nor the one that may open next time.
    expect(news).toEqual([{ guidelineId: G, count: 2, best: { label: V3.label, share: expect.any(Number), flag: 'likely' }, foundAt: now.toISOString() }])
    expect(result.detail).toContain('Found new PDFs that wait for your decision.')
    await check()
    expect(news).toHaveLength(1)
  })

  it('counts what waits in the overview, without the documents that are different or unread', async () => {
    listed(TRACKED, V3, LETTER, doc('gone', 'Gone'))
    pdfAt(V3, EDITION)
    pdfAt(LETTER, OTHER)
    await check()
    expect((await tracker.overview())[0]).toMatchObject({ waitingPdfs: 1 })
    await tracker.untrack(G)
    expect((await tracker.overview())[0]).toMatchObject({ waitingPdfs: 0 })
  })

  it('finds the PDFs again at the next check when the list could not be saved', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { addFound } = memory.repo
    memory.repo.addFound = async () => { throw new Error('database hiccup') }
    listed(TRACKED, V3)
    pdfAt(V3, EDITION)
    await check()
    memory.repo.addFound = addFound
    await check()
    expect(await rowOf(V3)).toMatchObject({ status: 'waiting', flag: 'likely' })
    expect(news).toHaveLength(1)
    errors.mockRestore()
  })

  it('does not fail the check when the list cannot be saved', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    memory.repo.addFound = async () => { throw new Error('database hiccup') }
    listed(TRACKED, V3)
    expect((await check()).status).toBe('unchanged')
    expect(errors).toHaveBeenCalled()
    errors.mockRestore()
  })

  it('removes the list with the guideline', async () => {
    listed(TRACKED, V3)
    pdfAt(V3, EDITION)
    await check()
    await tracker.forget(G)
    expect(memory.found.size).toBe(0)
  })
})
