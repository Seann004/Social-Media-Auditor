import { beforeEach, describe, expect, it } from 'vitest'
import type { DocumentLink, PageLink } from '../../../../src/features/guidelineTracking/documentLinks.js'
import { createTracker, type PossibleVersion, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import { WebsiteError, type OpenedUrl, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const G = 'g-1'
const PAGE = 'https://regulator.test/guidelines/deceptive-design'
const LINKED = 'https://regulator.test/consultation'
const TRACKED: DocumentLink = { url: 'https://regulator.test/files/2023/deceptive_design_guidelines_v2.pdf', label: 'Guidelines on deceptive design, version 2.0' }
const doc = (name: string, label: string, onLinked = false): DocumentLink => ({
  url: `https://regulator.test/files/${name}.pdf`, label, ...(onLinked ? { foundOn: { url: LINKED, title: 'Consultation on the deceptive design guidelines' } } : {}),
})
const V3 = doc('2027/deceptive_design_guidelines_v3', 'Guidelines on deceptive design, version 3.0')
const LETTER = doc('reply/deceptive_design_guidelines_feedback', 'Feedback on the guidelines on deceptive design', true)
const REWRITE = doc('2027/deceptive_design_guidelines_v3_draft', 'Guidelines on deceptive design, version 3.0 draft')

const GUIDELINE = [
  'Guidelines on deceptive design patterns in social media platform interfaces',
  'Platforms must not use deceptive design patterns when users sign up for an account.',
  'Consent must be as easy to withdraw as it is to give, with the same number of steps.',
  'Privacy settings should be shown clearly and grouped in one place for the user.',
  'Information about data processing must be given in plain and simple language.',
  'Users must be told about a data breach in a way that does not hide its consequences.',
  'Closing an account must not take more steps than opening one did before.',
  'Default settings must protect personal data rather than expose it to other users.',
  'Notifications must not pressure users into sharing more data than they intended.',
  'Platforms should test their interfaces with users to find deceptive designs early.',
]
const pdfOf = (lines: string[]) => buildPdf([textPage(lines)])
const EDITION = pdfOf([...GUIDELINE.slice(0, 4), 'Information about processing must be given in words a child understands.', ...GUIDELINE.slice(5), 'Version 3.0 adopted after public consultation.'])
const LETTER_PDF = pdfOf(['Response to the consultation', 'We welcome the guidelines on deceptive design patterns in social media platform interfaces.', 'Our members ask the authority to go further on enforcement and on fines.', 'We remain available for any further exchange.'])
const REWRITE_PDF = pdfOf([...GUIDELINE.slice(0, 3), 'Each platform shall appoint a design officer for its interfaces.', 'Annual reports on interface design are due every March to the authority.', 'Small platforms may follow a lighter procedure set out in the annex.', 'This replaces the earlier text of the guidelines in full.'])

let memory: MemoryTracking
let pages: Map<string, () => OpenedUrl>
let opened: string[]
let possible: PossibleVersion[]
let tracker: Tracker
const main = (url: string, text: string): PageLink => ({ url, text, inMain: true })
const listPage = (documents: DocumentLink[], links: PageLink[] = []) =>
  pages.set(PAGE, () => ({ kind: 'page', url: PAGE, title: 'Deceptive design', documents: documents.filter((d) => !d.foundOn).map(({ url, label }) => ({ url, label })), links }))
const linkedPage = (documents: DocumentLink[]) =>
  pages.set(LINKED, () => ({ kind: 'page', url: LINKED, title: 'Consultation on the deceptive design guidelines', documents: documents.map(({ url, label }) => ({ url, label })), links: [] }))
const pdfAt = (url: string, bytes: Buffer) => pages.set(url, () => ({ kind: 'pdf', url, bytes }))

const web: WebReader = {
  open: async (url) => {
    opened.push(url)
    const reply = pages.get(url)
    if (!reply) throw new WebsiteError('The website answered with an error (HTTP 404).')
    return reply()
  },
  printPage: async () => { throw new Error('not used') },
}

const track = () => tracker.track(G, { url: PAGE, mode: 'link', documentUrl: TRACKED.url, frequency: 'weekly' }, 'admin-1')
const check = () => tracker.check(G, 'manual')
const source = async () => (await tracker.state(G)).source

beforeEach(async () => {
  memory = createMemoryTracking({ [G]: 'Deceptive design' })
  pages = new Map()
  opened = []
  possible = []
  tracker = createTracker({
    repo: memory.repo, files: memory.files, web, now: () => new Date('2026-12-26T08:00:00.000Z'),
    events: { newVersion: () => undefined, trouble: () => undefined, possibleVersion: (p) => void possible.push(p) },
  })
  pdfAt(TRACKED.url, pdfOf(GUIDELINE))
  listPage([TRACKED], [main(LINKED, 'Public consultation')])
  linkedPage([])
  await track()
  opened = []
})

describe('a check opens a newly found PDF and compares it before following it', () => {
  it('saves and follows a real new edition on the typed page', async () => {
    listPage([TRACKED, V3], [main(LINKED, 'Public consultation')])
    pdfAt(V3.url, EDITION)
    expect((await check()).status).toBe('new_version')
    expect(await source()).toMatchObject({ documentUrl: V3.url, possible: null })
  })

  it('saves and follows a real new edition found on a linked page', async () => {
    const onLinked = { ...V3, foundOn: { url: LINKED, title: 'Versions' } }
    linkedPage([onLinked])
    pdfAt(V3.url, EDITION)
    expect((await check()).status).toBe('new_version')
    expect((await source())?.documentUrl).toBe(V3.url)
  })

  it('leaves out a feedback letter on a linked page, says so, and does not open it again', async () => {
    linkedPage([LETTER])
    pdfAt(LETTER.url, LETTER_PDF)
    const first = await check()
    expect(first.status).toBe('unchanged')
    expect(first.detail).toContain(`Found "${LETTER.label}", but its text is not this guideline's, so it was left out.`)
    const { versions } = await tracker.state(G)
    expect(versions).toHaveLength(1)
    expect(await source()).toMatchObject({ documentUrl: TRACKED.url, possible: null })
    opened = []
    expect((await check()).status).toBe('unchanged')
    expect(opened).not.toContain(LETTER.url)
  })

  it('keeps a heavy rewrite as a possible new version, tells the admins once, and saves nothing new', async () => {
    listPage([TRACKED, REWRITE], [main(LINKED, 'Public consultation')])
    pdfAt(REWRITE.url, REWRITE_PDF)
    const result = await check()
    expect(result.status).toBe('unchanged')
    expect(result.detail).toContain('Found a possible new version. Look at it on the Websites page.')
    expect((await tracker.state(G)).versions).toHaveLength(1)
    const kept = (await source())?.possible
    expect(kept).toMatchObject({ url: REWRITE.url, label: REWRITE.label, foundAt: '2026-12-26T08:00:00.000Z' })
    expect(kept!.share).toBeGreaterThanOrEqual(0.15)
    expect(kept!.share).toBeLessThan(0.5)
    expect(possible).toEqual([expect.objectContaining({ guidelineId: G, url: REWRITE.url, label: REWRITE.label })])
    await check()
    expect(possible).toHaveLength(1)
    expect((await source())?.possible?.url).toBe(REWRITE.url)
  })

  it('tries the most alike first, stops at the first that passes, and opens at most three', async () => {
    const others = [1, 2, 3, 4].map((n) => doc(`reply/deceptive_design_guidelines_comment_${n}`, `Comment ${n} on the guidelines on deceptive design`, true))
    linkedPage(others)
    others.forEach((o) => pdfAt(o.url, LETTER_PDF))
    listPage([TRACKED, V3], [main(LINKED, 'Public consultation')])
    pdfAt(V3.url, EDITION)
    expect((await check()).status).toBe('new_version')
    expect(opened.filter((u) => u.endsWith('.pdf') && u !== TRACKED.url)).toEqual([V3.url])

    opened = []
    const more = [5, 6, 7, 8].map((n) => doc(`reply/deceptive_design_guidelines_v3_comment_${n}`, `Comment ${n} on the guidelines on deceptive design, version 3.0`, true))
    linkedPage(more)
    more.forEach((o) => pdfAt(o.url, LETTER_PDF))
    await check()
    expect(opened.filter((u) => more.some((m) => m.url === u))).toHaveLength(3)
  })

  it('skips a found PDF that cannot be opened, and tries it again next time', async () => {
    listPage([TRACKED, V3], [main(LINKED, 'Public consultation')])
    expect((await check()).status).toBe('unchanged')
    expect((await source())?.knownUrls).not.toContain(V3.url)
    pdfAt(V3.url, EDITION)
    expect((await check()).status).toBe('new_version')
  })

  it('fails as before when the tracked PDF is gone and nothing found passes', async () => {
    listPage([LETTER], [])
    pdfAt(LETTER.url, LETTER_PDF)
    pages.delete(TRACKED.url)
    const result = await check()
    expect(result.status).toBe('failed')
    expect(result.detail).toContain('no longer links to a document like the one being tracked')
  })

  it('follows a found PDF that passes when the tracked PDF is gone', async () => {
    listPage([V3], [])
    pdfAt(V3.url, EDITION)
    expect((await check()).status).toBe('new_version')
    expect((await source())?.documentUrl).toBe(V3.url)
  })

  it('saves a change of the tracked PDF at the same address without comparing', async () => {
    pdfAt(TRACKED.url, LETTER_PDF)
    expect((await check()).status).toBe('new_version')
  })
})

describe('the admin decides on a possible new version', () => {
  beforeEach(async () => {
    listPage([TRACKED, REWRITE], [main(LINKED, 'Public consultation')])
    pdfAt(REWRITE.url, REWRITE_PDF)
    await check()
  })

  it('Not this one clears it, and later checks do not raise it again', async () => {
    await tracker.dismissPossible(G)
    expect((await source())?.possible).toBeNull()
    await check()
    expect((await source())?.possible).toBeNull()
    expect(possible).toHaveLength(1)
  })

  it('Not this one with nothing waiting does no harm', async () => {
    await tracker.dismissPossible(G)
    await expect(tracker.dismissPossible(G)).resolves.toBeUndefined()
  })

  it('Accept, by tracking that PDF, saves it as the new version and clears it', async () => {
    const result = await tracker.track(G, { url: PAGE, mode: 'link', documentUrl: REWRITE.url, frequency: 'weekly' }, 'admin-1')
    expect(result.status).toBe('new_version')
    expect(await source()).toMatchObject({ documentUrl: REWRITE.url, possible: null })
  })

  it('goes with the tracking when it is stopped', async () => {
    await tracker.untrack(G)
    expect(await source()).toBeNull()
  })

  it('is shown in the Websites list for that website only', async () => {
    const list = await tracker.overview()
    expect(list.find((o) => o.guidelineId === G)?.possible).toMatchObject({ url: REWRITE.url, label: REWRITE.label })
  })
})
