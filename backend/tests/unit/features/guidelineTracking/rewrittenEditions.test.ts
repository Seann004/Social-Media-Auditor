import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentLink, PageLink } from '../../../../src/features/guidelineTracking/documentLinks.js'
import type { FoundPdf } from '../../../../src/features/guidelineTracking/foundPdfRepository.js'
import { createTracker, type FoundNews, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { WebsiteError, type OpenedUrl } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { REWRITTEN_RULES, RULES_IN_ROMANIAN } from '../../../fixtures/rewrittenRules.js'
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

describe('a PDF with a newer edition in its name and hardly the same text', () => {
  const V3 = doc('deceptive_design_guidelines_v3', 'Guidelines on deceptive design, version 3.0')
  const REWRITTEN = pdfOf(...REWRITTEN_RULES)
  const appears = async (link: DocumentLink, bytes: Buffer) => {
    page(PAGE, [V2])
    await track()
    page(PAGE, [V2, link])
    pdfAt(link, bytes)
    await tracker.check(G, 'schedule')
  }
  const hidden = async (link: DocumentLink) => {
    expect(await rowOf(link)).toMatchObject({ flag: 'different' })
    expect(news).toEqual([])
  }

  it('is listed and told once', async () => {
    await appears(V3, REWRITTEN)
    const row = await rowOf(V3)
    expect(row).toMatchObject({ status: 'waiting', flag: 'unsure' })
    expect(row.share).toBeLessThan(0.15)
    expect(news).toMatchObject([{ count: 1, best: { label: V3.label, flag: 'unsure', share: row.share, backShare: row.backShare } }])
    await tracker.check(G, 'schedule')
    expect(news).toHaveLength(1)
    expect(await rowOf(V3)).toMatchObject({ status: 'waiting', flag: 'unsure' })
  })

  it('becomes the newest version when the admin saves it, and is followed from then on', async () => {
    await appears(V3, REWRITTEN)
    await tracker.useFound(G, (await rowOf(V3)).id, 'newest', 'admin-1')
    expect((await memory.repo.listVersions(G)).map((v) => [v.versionNo, v.sourceUrl])).toEqual([[2, V3.url], [1, V2.url]])
    expect(await memory.repo.getSource(G)).toMatchObject({ documentUrl: V3.url })
    expect(await rowOf(V3)).toMatchObject({ status: 'used' })
  })

  it('is not offered again once it is turned down', async () => {
    await appears(V3, REWRITTEN)
    await tracker.dismissFound(G, (await rowOf(V3)).id)
    await tracker.check(G, 'schedule')
    expect(await rowOf(V3)).toMatchObject({ status: 'dismissed' })
    expect(news).toHaveLength(1)
  })

  it('stays hidden when it is a translation', async () => {
    await appears(V3, pdfOf(...RULES_IN_ROMANIAN))
    await hidden(V3)
  })

  it('stays hidden when it is a letter', async () => {
    const letter = doc('comments_on_deceptive_design_guidelines', 'Comments on the guidelines on deceptive design')
    await appears(letter, REWRITTEN)
    await hidden(letter)
  })

  it('stays hidden when it is a letter that quotes the guideline', async () => {
    const long = Array.from({ length: 5 }, (_, i) => RULES.map((rule) => `${rule} Part ${i} adds rule ${i} about topic ${i} for case ${i}.`)).flat()
    pdfAt(V2, buildPdf([textPage(long.slice(0, 20)), textPage(long.slice(20))]))
    await appears(LETTER, pdfOf('Response to the consultation', long[1], 'We ask the authority to go further on enforcement and on fines.', 'Our members would welcome more time, and clearer examples for small companies.', 'We remain available for any further exchange.'))
    const row = await rowOf(LETTER)
    expect(row.backShare).toBeGreaterThan(0.15)
    await hidden(LETTER)
  })

  it('stays hidden when it is a draft', async () => {
    const draft = doc('deceptive_design_guidelines_v3_draft', 'Guidelines on deceptive design, version 3.0, draft')
    await appears(draft, REWRITTEN)
    await hidden(draft)
  })

  it('needs no version in its name when it took the place of the tracked PDF', async () => {
    const next = doc('deceptive_design_guidelines', 'Guidelines on deceptive design')
    page(PAGE, [V2])
    await track()
    page(PAGE, [next])
    pdfAt(next, REWRITTEN)
    await tracker.check(G, 'schedule')
    expect(await rowOf(next)).toMatchObject({ status: 'waiting', flag: 'unsure' })
    expect(news).toMatchObject([{ count: 1, best: { label: next.label } }])
  })

  it('is not a letter that is left when the tracked PDF is gone', async () => {
    page(PAGE, [V2])
    await track()
    page(PAGE, [LETTER])
    await tracker.check(G, 'schedule')
    await hidden(LETTER)
  })

  it('may be in the language of any saved version', async () => {
    page(PAGE, [V2])
    await track()
    await tracker.upload(G, { bytes: pdfOf(...RULES_IN_ROMANIAN), fileName: 'ro.pdf', label: null, placement: 'oldest', anyway: true }, 'admin-1')
    page(PAGE, [V2, V3])
    pdfAt(V3, REWRITTEN)
    await tracker.check(G, 'schedule')
    expect(await rowOf(V3)).toMatchObject({ status: 'waiting', flag: 'unsure' })
  })

  it('is listed without a notice when it is there as tracking starts', async () => {
    page(PAGE, [V2, V3])
    pdfAt(V3, REWRITTEN)
    await track()
    expect(await rowOf(V3)).toMatchObject({ status: 'waiting', flag: 'unsure' })
    expect(news).toEqual([])
  })

  it('is still a different document when the file at the tracked address changes', async () => {
    page(PAGE, [V2])
    await track()
    pdfAt(V2, REWRITTEN)
    await tracker.check(G, 'schedule')
    expect(await rowOf(V2)).toMatchObject({ status: 'waiting', flag: 'different' })
    expect(news).toHaveLength(1)
  })

  it('is told after a likely new version', async () => {
    const V4 = doc('deceptive_design_guidelines_v4', 'Guidelines on deceptive design, version 4.0')
    page(PAGE, [V2])
    await track()
    page(PAGE, [V2, V3, V4])
    pdfAt(V3, REWRITTEN)
    pdfAt(V4, FIRST)
    await tracker.check(G, 'schedule')
    expect(news).toMatchObject([{ count: 2, best: { label: V4.label, flag: 'likely' } }])
  })
})
