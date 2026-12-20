import { afterEach, describe, expect, it, vi } from 'vitest'
import { searchDocuments } from '../../../../src/features/guidelineTracking/deepSearch.js'
import type { PageLink } from '../../../../src/features/guidelineTracking/documentLinks.js'
import { WebsiteError, type OpenedUrl, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'

const SITE = 'https://www.esafety.test'
const TOP = `${SITE}/industry/basic-online-safety-expectations`
const GUIDANCE = `${SITE}/industry/regulatory-guidance`
const GUIDANCE_PDF = `${SITE}/files/BOSE-regulatory-guidance.pdf`
const PDF_BYTES = Buffer.from('%PDF-1.7 test')

type Page = Extract<OpenedUrl, { kind: 'page' }>
const main = (url: string, text: string): PageLink => ({ url, text, inMain: true })
const page = (url: string, title: string, links: PageLink[], documents: Page['documents'] = []): Page => ({ kind: 'page', url, title, documents, links })

/** A website kept in memory: each address answers with a page, a PDF, an error, or a wait. */
function fakeWeb(answers: Record<string, () => Promise<OpenedUrl>>, pdfLinks: Record<string, boolean | Error> = {}) {
  const opened: string[] = []
  const probed: string[] = []
  let open = 0
  let mostOpen = 0
  const web: WebReader = {
    async open(url) {
      opened.push(url)
      open += 1
      mostOpen = Math.max(mostOpen, open)
      try {
        const answer = answers[url]
        if (!answer) throw new WebsiteError('Not found.')
        return await answer()
      } finally {
        open -= 1
      }
    },
    printPage: async () => { throw new Error('not used') },
    async isPdfLink(url) {
      probed.push(url)
      const answer = pdfLinks[url]
      if (answer instanceof Error) throw answer
      return answer ?? false
    },
  }
  return { web, opened, probed, mostOpen: () => mostOpen }
}

afterEach(() => { vi.useRealTimers() })

describe('searchDocuments', () => {
  it('finds a PDF one level down, and says which page it was on (the eSafety BOSE shape)', async () => {
    const top = page(TOP, 'Basic Online Safety Expectations', [main(`${SITE}/industry`, 'Industry'), main(GUIDANCE, 'Regulatory guidance')])
    const { web } = fakeWeb({
      [`${SITE}/industry`]: async () => page(`${SITE}/industry`, 'Industry', []),
      [GUIDANCE]: async () => page(GUIDANCE, 'Regulatory guidance', [], [{ url: GUIDANCE_PDF, label: 'BOSE Regulatory Guidance' }]),
    })
    const found = await searchDocuments(web, top, ['Basic Online Safety Expectations: regulatory guidance'])
    expect(found.documents).toEqual([{ url: GUIDANCE_PDF, label: 'BOSE Regulatory Guidance', foundOn: { url: GUIDANCE, title: 'Regulatory guidance' } }])
    expect(found.unopened).toBe(0)
  })

  it('keeps the typed page\'s own PDFs first, and adds the ones one level down (the ICO shape)', async () => {
    const own = [{ url: `${SITE}/a.pdf`, label: 'Transparency' }, { url: `${SITE}/b.pdf`, label: 'Impact assessment' }]
    const top = page(TOP, 'Children\'s code', [main(`${SITE}/code`, 'Age appropriate design')], own)
    const { web } = fakeWeb({ [`${SITE}/code`]: async () => page(`${SITE}/code`, 'The code', [], [{ url: `${SITE}/code.pdf`, label: 'The code' }]) })
    const found = await searchDocuments(web, top, ['Age appropriate design'])
    expect(found.documents.map((d) => d.url)).toEqual([`${SITE}/a.pdf`, `${SITE}/b.pdf`, `${SITE}/code.pdf`])
  })

  it('counts a page that refuses or fails, and still finds the others', async () => {
    const top = page(TOP, 'Top', [main(`${SITE}/refuses`, 'One'), main(`${SITE}/broken`, 'Two'), main(GUIDANCE, 'Three')])
    const { web } = fakeWeb({
      [`${SITE}/refuses`]: async () => { throw new WebsiteError('Refused.', 'refused') },
      [`${SITE}/broken`]: async () => { throw new Error('boom') },
      [GUIDANCE]: async () => page(GUIDANCE, 'Guidance', [], [{ url: GUIDANCE_PDF, label: 'Guidance' }]),
    })
    const found = await searchDocuments(web, top, [])
    expect(found.unopened).toBe(2)
    expect(found.documents.map((d) => d.url)).toEqual([GUIDANCE_PDF])
  })

  it('does not keep what a page that leads to another website links to', async () => {
    const top = page(TOP, 'Top', [main(`${SITE}/moved`, 'Moved')])
    const { web } = fakeWeb({ [`${SITE}/moved`]: async () => page('https://elsewhere.test/x', 'Elsewhere', [], [{ url: 'https://elsewhere.test/x.pdf', label: 'X' }]) })
    const found = await searchDocuments(web, top, [])
    expect(found.documents).toEqual([])
    expect(found.unopened).toBe(1)
  })

  it('keeps a link that opens a PDF straight away, named by its link text', async () => {
    const top = page(TOP, 'Top', [main(`${SITE}/node/12`, 'The guidance')])
    const { web } = fakeWeb({ [`${SITE}/node/12`]: async () => ({ kind: 'pdf', url: `${SITE}/node/12`, bytes: PDF_BYTES }) })
    const found = await searchDocuments(web, top, [])
    expect(found.documents).toEqual([{ url: `${SITE}/node/12`, label: 'The guidance' }])
  })

  it('opens at most 3 pages at a time, and at most 10 in all', async () => {
    const links = Array.from({ length: 14 }, (_, i) => main(`${SITE}/p${i}`, `Page ${i}`))
    const answers = Object.fromEntries(links.map((l) => [l.url, () => new Promise<OpenedUrl>((done) => setTimeout(() => done(page(l.url, l.text, [])), 5))]))
    const fake = fakeWeb(answers)
    await searchDocuments(fake.web, page(TOP, 'Top', links), [])
    expect(fake.opened).toHaveLength(10)
    expect(fake.mostOpen()).toBe(3)
  })

  it('stops at the time limit, counts the pages still loading, and gives back what it found', async () => {
    vi.useFakeTimers()
    const top = page(TOP, 'Top', [main(GUIDANCE, 'Guidance'), main(`${SITE}/slow`, 'Slow')])
    const { web } = fakeWeb({
      [GUIDANCE]: async () => page(GUIDANCE, 'Guidance', [], [{ url: GUIDANCE_PDF, label: 'Guidance' }]),
      [`${SITE}/slow`]: () => new Promise<OpenedUrl>(() => {}),
    })
    const search = searchDocuments(web, top, [], { deadlineMs: 1000 })
    await vi.advanceTimersByTimeAsync(1000)
    const found = await search
    expect(found.documents.map((d) => d.url)).toEqual([GUIDANCE_PDF])
    expect(found.unopened).toBe(1)
  })

  describe('download links that do not say PDF', () => {
    it('keeps one that gives a PDF, and drops one that gives a page or fails', async () => {
      const top = page(TOP, 'Top', [main(`${SITE}/download/1`, 'Download the code'), main(`${SITE}/download/2`, 'Download'), main(`${SITE}/download/3`, 'Download')])
      const { web } = fakeWeb(
        { [`${SITE}/download/2`]: async () => page(`${SITE}/download/2`, 'A page', []), [`${SITE}/download/3`]: async () => page(`${SITE}/download/3`, 'Another', []) },
        { [`${SITE}/download/1`]: true, [`${SITE}/download/2`]: false, [`${SITE}/download/3`]: new Error('boom') },
      )
      const found = await searchDocuments(web, top, [])
      expect(found.documents).toEqual([{ url: `${SITE}/download/1`, label: 'Download the code' }])
    })

    it('asks about at most 20 on a page', async () => {
      const links = Array.from({ length: 25 }, (_, i) => ({ url: `${SITE}/download/${i}`, text: 'Download', inMain: false }))
      const fake = fakeWeb({})
      await searchDocuments(fake.web, page(TOP, 'Top', links), [], { maxPages: 0 })
      expect(fake.probed).toHaveLength(20)
    })

    it('works without them when the reader cannot check links', async () => {
      const top = page(TOP, 'Top', [main(`${SITE}/download/1`, 'Download')], [{ url: `${SITE}/a.pdf`, label: 'A' }])
      const { web } = fakeWeb({})
      const { isPdfLink: _unused, ...older } = web
      const found = await searchDocuments(older, top, [], { maxPages: 0 })
      expect(found.documents.map((d) => d.url)).toEqual([`${SITE}/a.pdf`])
    })
  })
})
