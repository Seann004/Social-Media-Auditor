import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createUrlGuard } from '../../../../src/features/evidence/urlGuard.js'
import { createArchive, unwrapArchived, withArchive } from '../../../../src/features/guidelineTracking/archive.js'
import { createWebReader, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'
import { pageReply, pdfReply, startRegulatorSite, type RegulatorSite } from '../../../fixtures/regulatorSite.js'

let site: RegulatorSite
let archive: RegulatorSite
let web: WebReader
let waits: number[] = []
let clock = 0
let whenWaiting = (_ms: number) => {}
const wait = async (ms: number) => { waits.push(ms); clock += ms; whenWaiting(ms) }
const pdf = buildPdf([textPage(['1.1 Services keep children safe.'])])
const TAKEN = '20261101093000'

const lookUp = (url: string) => `/cdx/search/cdx?url=${encodeURIComponent(url)}&output=json&fl=timestamp,original&filter=statuscode:200&limit=-1`
const archived = (url: string, reply: Parameters<RegulatorSite['set']>[1], timestamp = TAKEN) => {
  archive.set(lookUp(url), { type: 'application/json', body: JSON.stringify([['timestamp', 'original'], [timestamp, url]]) })
  archive.set(`/web/${timestamp}if_/${url}`, reply)
}

beforeAll(async () => {
  site = await startRegulatorSite()
  archive = await startRegulatorSite()
  const guard = () => createUrlGuard({ allowedPrivateHosts: [site.host, archive.host] })
  web = withArchive(createWebReader({ guard }), createArchive({ guard, origin: archive.origin, wait, now: () => clock }))
})
afterAll(async () => {
  await closeBrowser()
  await site.close()
  await archive.close()
})
beforeEach(() => {
  waits = []
  whenWaiting = () => {}
  clock += 60_000
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('a website that refuses the visit', () => {
  it('is read from the newest archive copy, under its own address and with the day of the copy', async () => {
    const url = `${site.origin}/code.pdf`
    site.set('/code.pdf', { status: 403, body: 'no' })
    archived(url, pdfReply(pdf))
    const opened = await web.open(url)
    expect(opened).toMatchObject({ kind: 'pdf', url, archivedAt: '2026-11-01T09:30:00.000Z' })
    expect(opened.kind === 'pdf' && opened.bytes.equals(pdf)).toBe(true)
  })

  it('lists the documents of an archived page under their own addresses', async () => {
    const url = `${site.origin}/codes`
    site.set('/codes', { status: 403, body: 'no' })
    archived(url, pageReply('Codes', `<a href="/web/${TAKEN}if_/${site.origin}/code-2026.pdf">Child safety code</a>`))
    expect(await web.open(url)).toMatchObject({ kind: 'page', url, documents: [{ url: `${site.origin}/code-2026.pdf`, label: 'Child safety code' }], archivedAt: '2026-11-01T09:30:00.000Z' })
  })

  it('prints an archived page', async () => {
    const url = `${site.origin}/online`
    site.set('/online', { status: 429, body: 'no' })
    archived(url, pageReply('Online code', '<p>1. Every service must keep children safe.</p>'.repeat(10)))
    expect(await web.printPage(url)).toMatchObject({ url, title: 'Online code', archivedAt: '2026-11-01T09:30:00.000Z' })
  })

  it('says so when the archive has no copy, or cannot be asked', async () => {
    site.set('/none.pdf', { status: 403, body: 'no' })
    archive.set(lookUp(`${site.origin}/none.pdf`), { type: 'application/json', body: '[]' })
    await expect(web.open(`${site.origin}/none.pdf`)).rejects.toMatchObject({ problem: 'refused', waitMs: null, message: expect.stringMatching(/403.*Internet Archive has no copy/) })
    site.set('/down.pdf', { status: 403, body: 'no' })
    archive.set(lookUp(`${site.origin}/down.pdf`), { status: 503, body: 'busy' })
    await expect(web.open(`${site.origin}/down.pdf`)).rejects.toMatchObject({ problem: 'refused', waitMs: 3_600_000, message: expect.stringMatching(/Internet Archive could not be reached/) })
  })
})

describe('the pace of the visits to the archive', () => {
  it('pauses between two visits, and waits as long as the archive asks', async () => {
    const url = `${site.origin}/busy.pdf`
    site.set('/busy.pdf', { status: 403, body: 'no' })
    archived(url, { status: 429, headers: { 'retry-after': '20' }, body: 'slow down' })
    whenWaiting = (ms) => { if (ms === 20_000) archived(url, pdfReply(pdf)) }
    expect((await web.open(url)).kind).toBe('pdf')
    expect(waits.slice(0, 2)).toEqual([5_000, 20_000])
  })
  it('gives up when it keeps saying no', async () => {
    const url = `${site.origin}/never.pdf`
    site.set('/never.pdf', { status: 403, body: 'no' })
    archived(url, { status: 429, body: 'slow down' })
    await expect(web.open(url)).rejects.toMatchObject({ problem: 'refused', waitMs: 3_600_000, message: expect.stringMatching(/has a copy of 1 November 2026, but it is turning automated visits away/) })
    expect(waits.filter((ms) => ms === 30_000)).toHaveLength(2)
  })
  it('loads only the words of an archived page', async () => {
    const url = `${site.origin}/heavy`
    site.set('/heavy', { status: 403, body: 'no' })
    archived(url, pageReply('Heavy', '<p>Rule</p><img src="/pic.png"><script src="/code.js"></script>'))
    const before = archive.hits.length
    await web.open(url)
    // The search, and the page itself once.
    expect(archive.hits.slice(before)).toHaveLength(2)
  })
})

describe('when the archive is left alone', () => {
  it('does not ask it when the website answers, or when the page is simply gone', async () => {
    site.set('/fine.pdf', pdfReply(pdf))
    const before = archive.hits.length
    expect((await web.open(`${site.origin}/fine.pdf`)).archivedAt).toBeUndefined()
    await expect(web.open(`${site.origin}/gone.pdf`)).rejects.toThrow(/404/)
    expect(archive.hits).toHaveLength(before)
  })

  it('never sends it an address with a password in it', async () => {
    site.set('/secret.pdf', { status: 403, body: 'no' })
    const before = archive.hits.length
    await expect(web.open(`http://me:pw@${site.host}/secret.pdf`)).rejects.toThrow()
    expect(archive.hits).toHaveLength(before)
  })
})

describe('what the public archive never hears of', () => {
  it('a signed link', async () => {
    site.set('/signed.pdf', { status: 403, body: 'no' })
    const before = archive.hits.length
    await expect(web.open(`${site.origin}/signed.pdf?X-Amz-Signature=abc`)).rejects.toThrow()
    await expect(web.open(`${site.origin}/signed.pdf?token=abc`)).rejects.toThrow()
    expect(archive.hits).toHaveLength(before)
  })
  it('a host on this network', async () => {
    const real = createArchive({ guard: () => { throw new Error('asked') } })
    for (const url of ['http://localhost:4000/a.pdf', 'http://10.0.0.5/a.pdf', 'http://[::1]/a.pdf', 'http://intranet/a.pdf', 'https://files.internal/a.pdf']) {
      expect(await real.latest(url)).toBeNull()
    }
    await expect(real.latest('https://regulator.gov/a.pdf')).rejects.toThrow('asked')
  })
})

describe('unwrapArchived', () => {
  it('gives the address inside an archive address, and leaves others alone', () => {
    expect(unwrapArchived('https://web.archive.org/web/20260101000000if_/https://a.test/x.pdf?y=1')).toBe('https://a.test/x.pdf?y=1')
    expect(unwrapArchived('https://a.test/web/guide/https-basics')).toBe('https://a.test/web/guide/https-basics')
  })
})

describe('withArchive, asking whether a link is a PDF', () => {
  it('passes the question on to the website reader, unchanged', async () => {
    const asked: string[] = []
    const reader: WebReader = { open: vi.fn(), printPage: vi.fn(), isPdfLink: async (url) => { asked.push(url); return true } }
    const wrapped = withArchive(reader, createArchive({ guard: () => createUrlGuard() }))
    expect(await wrapped.isPdfLink?.('https://a.test/download/1')).toBe(true)
    expect(asked).toEqual(['https://a.test/download/1'])
  })
})
