import { beforeEach, describe, expect, it } from 'vitest'
import { createTracker, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import type { DocumentLink, PageLink } from '../../../../src/features/guidelineTracking/documentLinks.js'
import { WebsiteError, type OpenedUrl, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const G = 'g-1'
const SITE = 'https://www.esafety.test'
const TOP = `${SITE}/industry/basic-online-safety-expectations`
const GUIDANCE = `${SITE}/industry/regulatory-guidance`
const ARCHIVE = `${SITE}/industry/guidance-archive`
const FILE = `${SITE}/files/BOSE-regulatory-guidance.pdf`
const FILE_2026 = `${SITE}/files/BOSE-regulatory-guidance-2026.pdf`
const LABEL = 'Basic Online Safety Expectations Regulatory Guidance'
const guidance = (verb: string) => buildPdf([textPage(['Regulatory guidance', '', `1.1 Services ${verb} take reasonable steps.`, '', '1.2 Reports are answered.'])])
const V1 = guidance('should')
const V2 = guidance('must')

let memory: MemoryTracking
let pages: Map<string, () => OpenedUrl>
let tracker: Tracker

const main = (url: string, text: string): PageLink => ({ url, text, inMain: true })
const topPage = (...links: PageLink[]) => pages.set(TOP, () => ({ kind: 'page', url: TOP, title: 'BOSE', documents: [], links }))
const deeperPage = (url: string, title: string, documents: DocumentLink[]) => pages.set(url, () => ({ kind: 'page', url, title, documents, links: [] }))
const pdfAt = (url: string, bytes: Buffer) => pages.set(url.replace(/\?.*$/, ''), () => ({ kind: 'pdf', url, bytes }))

const web: WebReader = {
  open: async (url) => {
    const reply = pages.get(url) ?? pages.get(url.replace(/\?.*$/, ''))
    if (!reply) throw new WebsiteError('The website answered with an error (HTTP 404).')
    return reply()
  },
  printPage: async () => { throw new Error('not used') },
}

beforeEach(() => {
  memory = createMemoryTracking({ [G]: 'Basic Online Safety Expectations: regulatory guidance' })
  pages = new Map()
  tracker = createTracker({ repo: memory.repo, files: memory.files, web, now: () => new Date('2026-12-21T08:00:00.000Z') })
  topPage(main(`${SITE}/industry`, 'Industry'), main(GUIDANCE, 'Regulatory guidance'), main(`${SITE}/broken`, 'Broken'))
  deeperPage(`${SITE}/industry`, 'Industry', [])
  deeperPage(GUIDANCE, 'Regulatory guidance', [{ url: FILE, label: LABEL }])
  pdfAt(FILE, V1)
})

const track = () => tracker.track(G, { url: TOP, mode: 'link', documentUrl: FILE, frequency: 'weekly' }, 'admin-1')

describe('looking one level deeper', () => {
  it('lists the PDF found one level down, suggests it, and counts the page that could not be opened', async () => {
    const preview = await tracker.preview(G, TOP)
    expect(preview).toMatchObject({
      kind: 'page',
      documents: [{ url: FILE, label: LABEL, foundOn: { url: GUIDANCE, title: 'Regulatory guidance' } }],
      suggestedUrl: FILE,
      unopened: 1,
    })
  })

  it('tracks the typed page and the PDF found one level down, with that PDF as version 1', async () => {
    expect((await track()).status).toBe('first_version')
    const state = await tracker.state(G)
    expect(state.source).toMatchObject({ url: TOP, mode: 'link', documentUrl: FILE, documentLabel: LABEL })
    expect(state.versions).toHaveLength(1)
    expect([...memory.documents.values()][0].equals(V1)).toBe(true)
  })

  it('finds it again on a later check: unchanged', async () => {
    await track()
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
  })

  it('still finds it when the regulator moves the link to another page, and saves nothing new for the same file', async () => {
    await track()
    topPage(main(ARCHIVE, 'Guidance archive'))
    deeperPage(ARCHIVE, 'Guidance archive', [{ url: FILE, label: LABEL }])
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
    expect((await tracker.state(G)).versions).toHaveLength(1)
  })

  it('finds a new edition on the page one level down', async () => {
    await track()
    deeperPage(GUIDANCE, 'Regulatory guidance', [{ url: FILE, label: LABEL }, { url: FILE_2026, label: `${LABEL} (updated February 2026)` }])
    pdfAt(FILE_2026, V2)
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
    expect(await tracker.foundPdfs(G)).toEqual([expect.objectContaining({ url: FILE_2026, status: 'waiting' })])
  })

  it('fails the check as before when the document is gone from everywhere', async () => {
    await track()
    deeperPage(GUIDANCE, 'Regulatory guidance', [])
    const check = await tracker.check(G, 'manual')
    expect(check.status).toBe('failed')
    expect(check.detail).toMatch(/no longer links to a document like the one being tracked/i)
  })

  it('stays unchanged with eSafety\'s changing ?v= number, and the links seen do not grow', async () => {
    let visit = 0
    pages.set(GUIDANCE, () => ({ kind: 'page', url: GUIDANCE, title: 'Regulatory guidance', documents: [{ url: `${FILE}?v=${1797802739784 + (visit += 1)}`, label: LABEL }], links: [] }))
    await tracker.track(G, { url: TOP, mode: 'link', documentUrl: `${FILE}?v=${1797802739784 + 1}`, frequency: 'weekly' }, 'admin-1')
    const seen = (await tracker.state(G)).source?.knownUrls.length
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
    expect((await tracker.check(G, 'manual')).status).toBe('unchanged')
    expect((await tracker.state(G)).source?.knownUrls.length).toBe(seen)
  })

  it('does not look deeper when the typed address is a PDF', async () => {
    const opened: string[] = []
    const reply = pages.get(FILE)!
    pages.set(FILE, () => { opened.push(FILE); return reply() })
    expect(await tracker.preview(G, FILE)).toMatchObject({ kind: 'pdf' })
    expect(opened).toEqual([FILE])
  })
})
