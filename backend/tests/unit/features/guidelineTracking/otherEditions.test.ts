import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentLink, PageLink } from '../../../../src/features/guidelineTracking/documentLinks.js'
import type { FoundPdf } from '../../../../src/features/guidelineTracking/foundPdfRepository.js'
import { createTracker, type FoundNews, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { WebsiteError, type OpenedUrl } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const G = 'g-1'
const SITE = 'https://regulator.test'
const PAGE = `${SITE}/deceptive-design`
const doc = (name: string, label: string, site = SITE): DocumentLink => ({ url: `${site}/files/${name}.pdf`, label })
const V2 = doc('deceptive_design_guidelines_v2', 'Guidelines on deceptive design, version 2.0')
const V1 = doc('deceptive_design_guidelines_v1', 'Guidelines on deceptive design, version 1.0')
const LETTER = doc('reply', 'Feedback from a company')

const RULES = [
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
const FINAL = pdfOf(...RULES)
const FIRST = pdfOf(...RULES.slice(0, 7), 'Comments on this text are welcome until the end of May.')
const OTHER = pdfOf('Response to the consultation', 'We ask the authority to go further on enforcement and on fines.', 'We remain available for any further exchange.')

let memory: MemoryTracking
let pages: Map<string, () => OpenedUrl>
let opened: string[]
let news: FoundNews[]
let now: Date
let tracker: Tracker

const page = (url: string, documents: DocumentLink[], links: PageLink[] = []) => pages.set(url, () => ({ kind: 'page', url, title: 'Design', documents, links }))
const pdfAt = ({ url }: DocumentLink, bytes: Buffer, tookMs = 0) => pages.set(url, () => {
  now = new Date(now.getTime() + tookMs)
  return { kind: 'pdf', url, bytes }
})
const REQUEST = { url: PAGE, mode: 'link', documentUrl: V2.url, frequency: 'weekly' } as const
const track = () => tracker.track(G, REQUEST, 'admin-1')
const found = (id = G) => tracker.foundPdfs(id)
const rowOf = async ({ url }: DocumentLink) => (await found()).find((r) => r.url === url) as FoundPdf
const openedOthers = () => opened.filter((url) => url.endsWith('.pdf') && url !== V2.url)

beforeEach(() => {
  const names: Record<string, string> = { [G]: 'Deceptive design' }
  memory = createMemoryTracking(names)
  pages = new Map()
  opened = []
  news = []
  now = new Date('2027-01-01T08:00:00.000Z')
  tracker = createTracker({
    repo: memory.repo, files: memory.files, now: () => now,
    web: {
      open: async (url) => {
        opened.push(url)
        const reply = pages.get(url)
        if (!reply) throw new WebsiteError('The website answered with an error (HTTP 404).')
        return reply()
      },
      printPage: async () => ({ bytes: FINAL, title: 'Design' }),
    },
    library: { create: async ({ name }) => { names['new-1'] = name; return 'new-1' }, remove: async () => undefined },
    events: { newVersion: () => undefined, trouble: () => undefined, foundPdfs: (n) => void news.push(n) },
  })
  pdfAt(V2, FINAL)
  pdfAt(V1, FIRST)
  pdfAt(LETTER, OTHER)
})

describe('the other PDFs of a page, when its tracking starts', () => {
  it('lists an older edition with its label and share, without a notice', async () => {
    page(PAGE, [V2, V1])
    expect((await track()).status).toBe('first_version')
    const row = await rowOf(V1)
    expect(row).toMatchObject({ label: V1.label, status: 'waiting', flag: 'older', problem: null })
    expect(row.share).toBeGreaterThan(0.7)
    expect((await tracker.overview())[0]).toMatchObject({ waitingPdfs: 1 })
    expect(news).toEqual([])
  })

  it('lets the admin save it as the earlier version, and goes on following the chosen PDF', async () => {
    page(PAGE, [V2, V1])
    await track()
    await tracker.useFound(G, (await rowOf(V1)).id, 'oldest', 'admin-1')
    const { versions, source } = await tracker.state(G)
    expect(versions.map((v) => [v.versionNo, v.sourceUrl])).toEqual([[2, V2.url], [1, V1.url]])
    expect(source?.documentUrl).toBe(V2.url)
  })

  it('marks a PDF about something else, and does not count it', async () => {
    page(PAGE, [V2, LETTER])
    await track()
    expect(await rowOf(LETTER)).toMatchObject({ status: 'waiting', flag: 'different' })
    expect((await tracker.overview())[0]).toMatchObject({ waitingPdfs: 0 })
    expect(news).toEqual([])
  })

  it('does not offer the saved text at a second address', async () => {
    pdfAt(V1, FINAL)
    page(PAGE, [V2, V1])
    await track()
    expect(await rowOf(V1)).toMatchObject({ status: 'used' })
  })

  it('does the same for a guideline that is made on the way', async () => {
    page(PAGE, [V2, V1])
    const { guidelineId } = await tracker.trackNew('Dark patterns', REQUEST, 'admin-1')
    expect(await found(guidelineId)).toMatchObject([{ url: V1.url, status: 'waiting', flag: 'older' }])
  })
})

describe('what is read when tracking starts', () => {
  const annexes = Array.from({ length: 7 }, (_, i) => doc(`annex_${i}`, `Annex ${i}`))

  it('reads the 5 most alike names, and leaves the rest as seen before', async () => {
    annexes.forEach((a) => pdfAt(a, OTHER))
    page(PAGE, [V2, ...annexes, V1])
    await track()
    expect(openedOthers()).toHaveLength(5)
    expect(openedOthers()[0]).toBe(V1.url)
    expect((await found()).filter((r) => r.status === 'seen_before' && r.readAt === null)).toHaveLength(3)
  })

  it('does not read PDFs of linked pages or of other websites', async () => {
    const deeper = doc('deceptive_design_guidelines_v1_reply', 'Guidelines on deceptive design, replies')
    const abroad = doc('deceptive_design_guidelines_ro', 'Guidelines on deceptive design, Romanian', 'https://elsewhere.test')
    for (const d of [deeper, abroad]) pdfAt(d, FIRST)
    page(PAGE, [V2, abroad], [{ url: `${SITE}/replies`, text: 'Replies', inMain: true }])
    page(`${SITE}/replies`, [deeper])
    await track()
    expect(openedOthers()).toEqual([])
    for (const d of [deeper, abroad]) expect(await rowOf(d)).toMatchObject({ status: 'seen_before', readAt: null })
  })

  it('starts no new one after 20 seconds, and the next check reads the rest', async () => {
    annexes.slice(0, 4).forEach((a) => pdfAt(a, OTHER, 11_000))
    page(PAGE, [V2, ...annexes.slice(0, 4)])
    await track()
    const unread = async () => (await found()).filter((r) => r.readAt === null)
    expect(await unread()).toHaveLength(2)
    await tracker.check(G, 'manual')
    expect(await unread()).toEqual([])
  })

  it.each(['file', 'page'] as const)('reads nothing else when the address is tracked as a %s', async (mode) => {
    await tracker.track(G, { url: V2.url, mode, frequency: 'weekly' }, 'admin-1')
    expect(openedOthers()).toEqual([])
    expect(await found()).toEqual([])
  })
})

describe('when something goes wrong at the start', () => {
  it('says why a PDF did not open, reads the others and saves the tracking', async () => {
    const gone = doc('deceptive_design_guidelines_v0', 'Guidelines on deceptive design, version 0.5')
    page(PAGE, [V2, gone, V1])
    expect((await track()).status).toBe('first_version')
    expect(await rowOf(gone)).toMatchObject({ status: 'seen_before', readAt: null, problem: expect.stringMatching(/404/) })
    expect(await rowOf(V1)).toMatchObject({ flag: 'older' })
  })

  it('saves the tracking when the list cannot be saved', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    memory.repo.addFound = async () => { throw new Error('database hiccup') }
    page(PAGE, [V2, V1])
    expect((await track()).status).toBe('first_version')
    expect((await tracker.state(G)).source).toMatchObject({ url: PAGE })
    expect(errors).toHaveBeenCalled()
    errors.mockRestore()
  })

  it('reads nothing while there is no version to compare with, and the next check does', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { insertVersion } = memory.repo
    memory.repo.insertVersion = async () => { throw new Error('database hiccup') }
    page(PAGE, [V2, V1])
    expect((await track()).status).toBe('failed')
    expect(openedOthers()).toEqual([])
    expect(await rowOf(V1)).toMatchObject({ status: 'seen_before', readAt: null, tries: 0 })
    await tracker.check(G, 'manual')
    expect(await rowOf(V1)).toMatchObject({ status: 'seen_before', readAt: null, tries: 0 })
    memory.repo.insertVersion = insertVersion
    await tracker.check(G, 'manual')
    expect(await rowOf(V1)).toMatchObject({ flag: 'older' })
    errors.mockRestore()
  })
})

describe('what every check does with the PDFs that were never read', () => {
  /** As tracking left them before this release. */
  const neverRead = async (...docs: DocumentLink[]) => {
    for (const d of docs) await memory.repo.patchFound((await rowOf(d)).id, { status: 'seen_before', readAt: null, flag: null, share: null, backShare: null, textHash: null })
  }

  it('finds the newer edition that was on the page already, and tells it once', async () => {
    page(PAGE, [V2, V1])
    await tracker.track(G, { ...REQUEST, documentUrl: V1.url }, 'admin-1')
    await neverRead(V2)
    await tracker.check(G, 'manual')
    expect(await rowOf(V2)).toMatchObject({ status: 'waiting', flag: 'likely' })
    expect(news).toMatchObject([{ count: 1, best: { label: V2.label, flag: 'likely' } }])
    opened = []
    await tracker.check(G, 'manual')
    expect(opened).toEqual([PAGE, V1.url])
    expect(news).toHaveLength(1)
  })

  it('tells nothing when they are other documents', async () => {
    page(PAGE, [V2, LETTER])
    await track()
    await neverRead(LETTER)
    await tracker.check(G, 'manual')
    expect(await rowOf(LETTER)).toMatchObject({ flag: 'different' })
    expect(news).toEqual([])
  })

  it('says nothing about one that never opens, unless its name is like the guideline', async () => {
    const annex = doc('annex', 'Annex on fees')
    pages.delete(V1.url)
    page(PAGE, [V2, annex, V1])
    await track()
    for (let i = 0; i < 4; i++) await tracker.check(G, 'manual')
    expect(await rowOf(annex)).toMatchObject({ status: 'seen_before', tries: 3 })
    expect(await rowOf(V1)).toMatchObject({ status: 'waiting', tries: 3, problem: expect.stringMatching(/404/) })
    expect(news).toMatchObject([{ count: 1, best: { label: V1.label } }])
  })

  it('reads those at the same website with and without www', async () => {
    const www = { ...V1, url: V1.url.replace('https://', 'https://www.') }
    pdfAt(www, FIRST)
    page(PAGE, [V2, www])
    await track()
    expect(await rowOf(www)).toMatchObject({ status: 'waiting', flag: 'older' })
  })

  it('offers the text at its other address when the first one is not waiting any more', async () => {
    const copy = doc('copy', 'Guidelines on deceptive design, version 3.0')
    const V3 = pdfOf(...RULES.slice(0, 7), 'Default settings must protect every child.')
    page(PAGE, [V2])
    await track()
    pdfAt(copy, V3)
    page(PAGE, [V2, copy])
    await tracker.check(G, 'manual')
    pdfAt(V2, V3)
    await tracker.check(G, 'manual')
    expect([(await rowOf(copy)).status, (await rowOf(V2)).status]).toEqual(['seen_before', 'waiting'])
    pdfAt(V2, FINAL)
    await tracker.check(G, 'manual')
    expect([(await rowOf(copy)).status, (await rowOf(V2)).status]).toEqual(['waiting', 'seen_before'])
    expect(news).toHaveLength(1)
  })

  it('never brings a turned-down text back by its other address', async () => {
    const copy = doc('deceptive_design_guidelines_first', 'Guidelines on deceptive design, first edition')
    pdfAt(copy, FIRST)
    page(PAGE, [V2, V1, copy])
    await track()
    const offered = (await found()).filter((r) => r.status === 'waiting')
    expect(offered).toHaveLength(1)
    await tracker.dismissFound(G, offered[0].id)
    await tracker.check(G, 'manual')
    page(PAGE, [offered[0].url === V1.url ? copy : V1])
    await tracker.check(G, 'manual')
    expect((await found()).filter((r) => r.status === 'waiting')).toEqual([])
  })

  it('reads 10 at a check, and the rest at the next one', async () => {
    const annexes = Array.from({ length: 17 }, (_, i) => doc(`annex_${i}`, `Annex ${i}`))
    annexes.forEach((a) => pdfAt(a, OTHER))
    page(PAGE, [V2, ...annexes])
    await track()
    const unread = async () => (await found()).filter((r) => r.readAt === null)
    expect(await unread()).toHaveLength(12)
    await tracker.check(G, 'manual')
    expect((await unread()).map((r) => r.status)).toEqual(['seen_before', 'seen_before'])
    await tracker.check(G, 'manual')
    expect(await unread()).toEqual([])
  })

  it('does not open those of linked pages or of other websites', async () => {
    const deeper = doc('deceptive_design_replies', 'Guidelines on deceptive design, replies')
    const abroad = doc('deceptive_design_ro', 'Guidelines on deceptive design, Romanian', 'https://elsewhere.test')
    page(PAGE, [V2, abroad], [{ url: `${SITE}/replies`, text: 'Replies', inMain: true }])
    page(`${SITE}/replies`, [deeper])
    await track()
    await tracker.check(G, 'manual')
    expect(openedOthers()).toEqual([])
  })

  it('leaves alone what was turned down', async () => {
    page(PAGE, [V2, V1])
    await track()
    await tracker.dismissFound(G, (await rowOf(V1)).id)
    opened = []
    await tracker.check(G, 'manual')
    expect(openedOthers()).toEqual([])
    expect(await rowOf(V1)).toMatchObject({ status: 'dismissed' })
  })
})

describe('choosing the same page again', () => {
  it('lists a PDF that was seen before and never read', async () => {
    page(PAGE, [V2, V1])
    await track()
    await memory.repo.patchFound((await rowOf(V1)).id, { status: 'seen_before', readAt: null, flag: null, share: null, backShare: null, textHash: null })
    await track()
    expect(await rowOf(V1)).toMatchObject({ status: 'waiting', flag: 'older' })
  })

  it('does not list the PDF that is chosen now, although it did not open before', async () => {
    pages.delete(V1.url)
    page(PAGE, [V2, V1])
    await track()
    expect(await rowOf(V1)).toMatchObject({ readAt: null, tries: 1 })
    pdfAt(V1, FIRST)
    await tracker.track(G, { ...REQUEST, documentUrl: V1.url }, 'admin-1')
    expect((await found()).filter((r) => r.status === 'waiting')).toEqual([])
  })

  it('forgets the undecided PDFs when the text of the page is tracked instead', async () => {
    page(PAGE, [V2, V1])
    await track()
    await tracker.track(G, { url: PAGE, mode: 'page', frequency: 'weekly' }, 'admin-1')
    expect(await found()).toEqual([])
  })

  it('leaves alone what was turned down or saved', async () => {
    page(PAGE, [V2, V1, LETTER])
    await track()
    await tracker.dismissFound(G, (await rowOf(LETTER)).id)
    await tracker.useFound(G, (await rowOf(V1)).id, 'oldest', 'admin-1')
    opened = []
    await track()
    expect([(await rowOf(LETTER)).status, (await rowOf(V1)).status]).toEqual(['dismissed', 'used'])
    expect(openedOthers()).toEqual([])
  })
})
