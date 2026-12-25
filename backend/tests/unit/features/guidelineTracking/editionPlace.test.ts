import { beforeEach, describe, expect, it } from 'vitest'
import { rankDocuments, type DocumentLink, type PageLink } from '../../../../src/features/guidelineTracking/documentLinks.js'
import { createTracker, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { WebsiteError, type OpenedUrl, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

// Real EDPB names: the tracked edition and the draft sit on the guideline page; a consultation letter sits on a linked page.
const EDPB = 'https://www.edpb.europa.eu'
const PAGE = `${EDPB}/documents/guideline/guidelines-032022-on-deceptive-design-patterns-in-social-media-platform_en`
const V2_URL = `${EDPB}/system/files/2023-02/edpb_03-2022_guidelines_on_deceptive_design_patterns_in_social_media_platform_interfaces_v2_en_0.pdf`
const TRACKED: DocumentLink = { url: V2_URL, label: 'Guidelines 03/2022 - Version 2.0' }
const DRAFT: DocumentLink = {
  url: `${EDPB}/system/files/2022-03/edpb_03-2022_guidelines_on_dark_patterns_in_social_media_platform_interfaces_en.pdf`,
  label: 'edpb_03-2022_guidelines_on_dark_patterns_in_social_media_platform_interfaces_en.pdf',
}
const CONSULTATION = `${EDPB}/our-work-tools/documents/public-consultations/2022/guidelines-32022-dark-patterns-social-media_en`
const letter = (n: number): DocumentLink => ({
  url: `${EDPB}/system/files/documents/webform/public_consultation_reply/EDPB%2520consultation%2520-%2520Guidelines%2520on%2520dark%2520patterns%2520in%2520social%2520media%2520platform%2520interfaces-${n}.pdf`,
  label: 'View feedback',
  foundOn: { url: CONSULTATION, title: 'Guidelines 3/2022 on Dark patterns in social media platform interfaces: How to recognise and avoid them | European Data Protection Board' },
})

// A list of versions, each on its own page with a download button for its PDF.
const LIST = 'https://regulator.test/code/versions'
const versionPage = (n: number) => `https://regulator.test/code/version-${n}`
const versionPdf = (n: number): DocumentLink => ({
  url: `https://regulator.test/files/children-code-version-${n}.pdf`,
  label: `Children's Code Version ${n}.0`,
  foundOn: { url: versionPage(n), title: `Children's Code, version ${n}` },
})

describe('which PDFs a check tries, from the typed page and linked pages alike', () => {
  const ranked = (documents: DocumentLink[], tracked: DocumentLink, known: string[]) => rankDocuments(documents, tracked, known)

  it('lists an alike letter on a linked page to be compared, and keeps the tracked PDF as the current one', () => {
    expect(ranked([TRACKED, DRAFT, letter(1)], TRACKED, [TRACKED.url, DRAFT.url])).toEqual({ current: TRACKED, candidates: [letter(1)] })
  })

  it('lists the most alike first: a new edition on the typed page before letters on linked pages', () => {
    const v3: DocumentLink = { url: `${EDPB}/system/files/2027-01/edpb_03-2022_guidelines_on_deceptive_design_patterns_v3_en.pdf`, label: 'Guidelines 03/2022 - Version 3.0' }
    expect(ranked([letter(1), v3, TRACKED, DRAFT, letter(2)], TRACKED, [TRACKED.url, DRAFT.url]).candidates[0]).toEqual(v3)
  })

  it('lists a new version page of a list of versions', () => {
    const tracked = versionPdf(2)
    expect(ranked([versionPdf(1), tracked, versionPdf(3)], tracked, [versionPdf(1).url, tracked.url])).toEqual({ current: tracked, candidates: [versionPdf(3)] })
  })

  it('lists nothing to try when no new PDF appeared', () => {
    const tracked = versionPdf(2)
    expect(ranked([versionPdf(1), tracked], tracked, [versionPdf(1).url, tracked.url])).toEqual({ current: tracked, candidates: [] })
  })

  it('leaves out PDFs seen before, and names numbered apart', () => {
    const other: DocumentLink = { url: `${EDPB}/system/files/guidelines_02-2022_en.pdf`, label: 'Guidelines 02/2022 on deceptive design patterns in social media platform interfaces' }
    expect(ranked([TRACKED, DRAFT, other], { ...TRACKED, label: 'Guidelines 03/2022 on deceptive design patterns in social media platform interfaces' }, [TRACKED.url]).candidates).not.toContainEqual(other)
    expect(ranked([TRACKED, letter(1)], TRACKED, [TRACKED.url, letter(1).url]).candidates).toEqual([])
  })

  it('lists an alike PDF on a linked page when the tracked PDF is gone', () => {
    const moved: DocumentLink = { ...TRACKED, url: `${EDPB}/system/files/2023-02/moved_v2_en.pdf`, foundOn: { url: CONSULTATION, title: 'Archive' } }
    expect(ranked([moved], TRACKED, [TRACKED.url])).toEqual({ current: null, candidates: [moved] })
    // An alike one seen before stays the fallback, as it was before the text was compared.
    expect(ranked([DRAFT, moved], TRACKED, [TRACKED.url, DRAFT.url])).toEqual({ current: DRAFT, candidates: [moved] })
  })

  it('lists the only new link with the same text when names say nothing and the tracked PDF is gone', () => {
    const tracked = { url: 'https://regulator.test/a81f.pdf', label: 'Download PDF' }
    const next = { url: 'https://regulator.test/b22c.pdf', label: 'Download PDF' }
    expect(ranked([next], tracked, [tracked.url])).toEqual({ current: null, candidates: [next] })
  })

  it('lists nothing when the tracked PDF is gone and nothing is alike', () => {
    expect(ranked([{ url: `${EDPB}/system/files/annual-report.pdf`, label: 'Annual report 2026' }], TRACKED, [TRACKED.url])).toEqual({ current: null, candidates: [] })
  })
})

const G = 'g-1'
const pdf = (word: string) => buildPdf([textPage(['Guidelines 03/2022', '', `1.1 Platforms ${word} avoid deceptive design.`])])
// A consultation reply: it names the guideline, but its text is another document's.
const letterPdf = () => buildPdf([textPage(['Response to the EDPB consultation', 'We welcome Guidelines 03/2022 and ask the Board to go further on fines.', 'We remain available for any further exchange.'])])

let memory: MemoryTracking
let pages: Map<string, () => OpenedUrl>
let tracker: Tracker
const main = (url: string, text: string): PageLink => ({ url, text, inMain: true })
const page = (url: string, title: string, documents: DocumentLink[], links: PageLink[] = []) =>
  pages.set(url, () => ({ kind: 'page', url, title, documents: documents.map(({ url: u, label }) => ({ url: u, label })), links }))
const pdfAt = (url: string, bytes: Buffer) => pages.set(url, () => ({ kind: 'pdf', url, bytes }))

const web: WebReader = {
  open: async (url) => {
    const reply = pages.get(url)
    if (!reply) throw new WebsiteError('The website answered with an error (HTTP 404).')
    return reply()
  },
  printPage: async () => { throw new Error('not used') },
}

beforeEach(() => {
  memory = createMemoryTracking({ [G]: 'EDPD' })
  pages = new Map()
  tracker = createTracker({ repo: memory.repo, files: memory.files, web, now: () => new Date('2026-12-26T08:00:00.000Z') })
  pdfAt(TRACKED.url, pdf('must'))
  pdfAt(DRAFT.url, pdf('should'))
})

describe('checking a page whose linked pages hold alike PDFs', () => {
  it('stays unchanged on the first deeper check of a tracking set up before the deeper search, and records the letter as seen', async () => {
    // Set up while the page linked nowhere: only the typed page's PDFs are recorded.
    page(PAGE, 'Guidelines 03/2022', [TRACKED, DRAFT])
    await tracker.track(G, { url: PAGE, mode: 'link', documentUrl: TRACKED.url, frequency: 'weekly' }, 'admin-1')
    page(PAGE, 'Guidelines 03/2022', [TRACKED, DRAFT], [main(CONSULTATION, 'Public consultation')])
    page(CONSULTATION, letter(1).foundOn!.title, [letter(1)])
    pdfAt(letter(1).url, letterPdf())
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
    const { source, versions } = await tracker.state(G)
    expect(versions).toHaveLength(1)
    expect(source).toMatchObject({ documentUrl: TRACKED.url, documentLabel: TRACKED.label })
    expect(source?.knownUrls.some((u) => u.includes('public_consultation_reply'))).toBe(true)
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
  })

  it('stays unchanged when a further letter appears on the linked page', async () => {
    page(PAGE, 'Guidelines 03/2022', [TRACKED, DRAFT], [main(CONSULTATION, 'Public consultation')])
    page(CONSULTATION, letter(1).foundOn!.title, [letter(1)])
    await tracker.track(G, { url: PAGE, mode: 'link', documentUrl: TRACKED.url, frequency: 'weekly' }, 'admin-1')
    page(CONSULTATION, letter(1).foundOn!.title, [letter(1), letter(2)])
    pdfAt(letter(2).url, letterPdf())
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
    expect((await tracker.state(G)).source?.documentUrl).toBe(TRACKED.url)
  })

  it('saves the new version from a new version page on a list of versions', async () => {
    page(LIST, 'Versions', [], [main(versionPage(1), 'Version 1'), main(versionPage(2), 'Version 2')])
    for (const n of [1, 2]) page(versionPage(n), versionPdf(n).foundOn!.title, [versionPdf(n)])
    pdfAt(versionPdf(2).url, pdf('should'))
    await tracker.track(G, { url: LIST, mode: 'link', documentUrl: versionPdf(2).url, frequency: 'weekly' }, 'admin-1')
    page(LIST, 'Versions', [], [main(versionPage(1), 'Version 1'), main(versionPage(2), 'Version 2'), main(versionPage(3), 'Version 3')])
    page(versionPage(3), versionPdf(3).foundOn!.title, [versionPdf(3)])
    pdfAt(versionPdf(3).url, pdf('must'))
    expect((await tracker.check(G, 'manual')).status).toBe('new_version')
    expect((await tracker.state(G)).source?.documentUrl).toBe(versionPdf(3).url)
  })
})
