import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createUrlGuard } from '../../../../src/features/evidence/urlGuard.js'
import { createWebReader, WebsiteError, type WebReader } from '../../../../src/features/guidelineTracking/webDocument.js'
import { readPdf, plainText } from '../../../../src/features/guidelineTracking/pdfText.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'
import { pageReply, pdfReply, startRegulatorSite, type RegulatorSite } from '../../../fixtures/regulatorSite.js'

let site: RegulatorSite
let web: WebReader
const pdf = buildPdf([textPage(['1.1 Services keep children safe.'])])

beforeAll(async () => {
  site = await startRegulatorSite()
  web = createWebReader({ guard: () => createUrlGuard({ allowedPrivateHosts: [site.host] }), maxBytes: 200_000 })
})
afterAll(async () => {
  await closeBrowser()
  await site.close()
})

const clauses = Array.from({ length: 30 }, (_, i) => `<p>${i + 1}. Every service must follow duty number ${i + 1} for the safety of children.</p>`).join('')

describe('open', () => {
  it('reads a PDF, through a redirect', async () => {
    site.set('/code.pdf', pdfReply(pdf))
    site.set('/latest', { status: 302, headers: { location: '/code.pdf' } })
    const opened = await web.open(`${site.origin}/latest`)
    expect(opened).toMatchObject({ kind: 'pdf', url: `${site.origin}/code.pdf` })
    expect(opened.kind === 'pdf' && opened.bytes.equals(pdf)).toBe(true)
  })

  it('knows a PDF by its content, whatever the server calls it', async () => {
    site.set('/download?id=1', { type: 'application/octet-stream', body: pdf })
    expect((await web.open(`${site.origin}/download?id=1`)).kind).toBe('pdf')
  })

  it('lists the PDFs of a web page, also links a script adds', async () => {
    site.set('/codes', pageReply('Codes of practice', `<a href="/code.pdf">Child safety code</a><script>
      const a = document.createElement('a'); a.href = '/annex.pdf'; a.textContent = 'Annex'; document.querySelector('main').append(a)</script>`))
    const opened = await web.open(`${site.origin}/codes`)
    expect(opened).toMatchObject({
      kind: 'page',
      title: 'Codes of practice',
      documents: [{ url: `${site.origin}/code.pdf`, label: 'Child safety code' }, { url: `${site.origin}/annex.pdf`, label: 'Annex' }],
    })
  })

  it.each([
    ['a refusal', { status: 403, body: 'no' }, /refused.*403/i],
    ['a missing page', { status: 404, body: 'gone' }, /404/],
    ['an empty answer', { status: 202, body: '' }, /refused/i],
    ['a file that is neither a page nor a PDF', { type: 'image/png', body: 'x' }, /neither a web page nor a PDF/i],
  ])('explains %s', async (_name, reply, message) => {
    site.set('/bad', reply)
    const failure = web.open(`${site.origin}/bad`)
    await expect(failure).rejects.toBeInstanceOf(WebsiteError)
    await expect(failure).rejects.toThrow(message)
  })

  it('tries again once when the connection drops, and not for ever', async () => {
    site.set('/shaky.pdf', { ...pdfReply(pdf), drops: 1 })
    expect((await web.open(`${site.origin}/shaky.pdf`)).kind).toBe('pdf')
    site.set('/dead.pdf', { ...pdfReply(pdf), drops: 100 })
    await expect(web.open(`${site.origin}/dead.pdf`)).rejects.toThrow(/could not be reached/i)
    expect(site.hits.filter((path) => path === '/dead.pdf')).toHaveLength(2)
  })

  it('waits for a slow document as long as it keeps coming, and gives up when it stops', async () => {
    const impatient = createWebReader({ guard: () => createUrlGuard({ allowedPrivateHosts: [site.host] }), timeoutMs: 400 })
    site.set('/slow.pdf', { ...pdfReply(pdf), slowly: 100 })
    expect((await impatient.open(`${site.origin}/slow.pdf`)).kind).toBe('pdf')
    site.set('/stuck.pdf', { ...pdfReply(pdf), stalls: true })
    await expect(impatient.open(`${site.origin}/stuck.pdf`)).rejects.toThrow(/did not answer in time/i)
  })

  it('refuses a file over the size limit, a private address and an endless redirect', async () => {
    site.set('/big.pdf', pdfReply(Buffer.concat([pdf, Buffer.alloc(300_000)])))
    await expect(web.open(`${site.origin}/big.pdf`)).rejects.toThrow(/larger than/i)
    await expect(web.open('http://127.0.0.1:9/x.pdf')).rejects.toThrow(/not.*public|non-public/i)
    await expect(web.open('http://169.254.169.254/latest')).rejects.toBeInstanceOf(WebsiteError)
    site.set('/loop', { status: 302, headers: { location: '/loop' } })
    await expect(web.open(`${site.origin}/loop`)).rejects.toThrow(/redirects/i)
  })

  it('does not follow a redirect to a private address', async () => {
    site.set('/sly', { status: 302, headers: { location: 'http://169.254.169.254/secret' } })
    await expect(web.open(`${site.origin}/sly`)).rejects.toThrow(/non-public/i)
  })
})

describe('open, the links of a page', () => {
  it('gives every link, and says which sit in the main part', async () => {
    site.set('/hub', pageReply('Hub', '<a href="/guidance">Regulatory guidance</a>'))
    const opened = await web.open(`${site.origin}/hub`)
    expect(opened.kind === 'page' && opened.links).toEqual(expect.arrayContaining([
      { url: `${site.origin}/guidance`, text: 'Regulatory guidance', inMain: true },
      { url: `${site.origin}/news`, text: 'News of today', inMain: false },
    ]))
  })

  it('reads the title of a link in a closed section, and otherwise what the page shows or describes', async () => {
    site.set('/editions', pageReply('Editions', `
      <a href="/v2.pdf">Version 2<span style="display:none"> hidden words</span></a>
      <a href="/icon.pdf"><svg><style>.a { fill: red }</style><title>PDF icon</title></svg></a>
      <a href="/picture.pdf" aria-label="Picture summary"><img alt=""></a>
      <div style="display:none"><a href="/v1.pdf">\n  Guidelines 3/2022\n  <b>v1</b></a></div>
      <details><summary>Older</summary><a href="/v0.pdf">Guidelines 3/2022 draft</a></details>`))
    const opened = await web.open(`${site.origin}/editions`)
    expect(opened.kind === 'page' && opened.documents.map((d) => d.label)).toEqual(['Version 2', 'icon.pdf', 'Picture summary', 'Guidelines 3/2022 v1', 'Guidelines 3/2022 draft'])
  })
})

describe('isPdfLink', () => {
  const big = Buffer.concat([pdf, Buffer.alloc(1_000_000, 32)])

  it('says yes for a link that gives a PDF, reading only its start', async () => {
    site.set('/download/1', { type: 'application/octet-stream', body: big })
    expect(await web.isPdfLink?.(`${site.origin}/download/1`)).toBe(true)
  })

  it('says yes through a redirect, and no for a web page', async () => {
    site.set('/download/2', { status: 302, headers: { location: '/code.pdf' } })
    site.set('/code.pdf', pdfReply(pdf))
    site.set('/download/3', pageReply('A page', 'Nothing here'))
    expect(await web.isPdfLink?.(`${site.origin}/download/2`)).toBe(true)
    expect(await web.isPdfLink?.(`${site.origin}/download/3`)).toBe(false)
  })

  it('says no for an address the guard refuses, without asking it', async () => {
    const asked: string[] = []
    const guarded = createWebReader({ guard: () => ({ check: async (url) => { asked.push(url); return { allowed: false, reason: 'private' } } }) })
    expect(await guarded.isPdfLink?.('http://10.0.0.1/download/1')).toBe(false)
    expect(asked).toEqual(['http://10.0.0.1/download/1'])
  })
})

describe('printPage', () => {
  it('saves the text of a page as a PDF, without its menu and footer', async () => {
    site.set('/online-code', pageReply('Online code', clauses))
    const printed = await web.printPage(`${site.origin}/online-code`)
    const text = plainText(await readPdf(printed.bytes))
    expect(printed.title).toBe('Online code')
    expect(text).toContain('duty number 30')
    expect(text).not.toContain('News of today')
    expect(text).not.toContain('all rights reserved')
  })

  it('gives the same text for the same page, every time', async () => {
    const [a, b] = [await web.printPage(`${site.origin}/online-code`), await web.printPage(`${site.origin}/online-code`)]
    expect(plainText(await readPdf(a.bytes))).toBe(plainText(await readPdf(b.bytes)))
  })

  it('gives up on a page that hangs', async () => {
    const impatient = createWebReader({ guard: () => createUrlGuard({ allowedPrivateHosts: [site.host] }), timeoutMs: 3_000 })
    site.set('/hangs', pageReply('Code', `${clauses}<script>addEventListener('load', () => setTimeout(() => { for (;;); }, 100))</script>`))
    await expect(impatient.printPage(`${site.origin}/hangs`)).rejects.toThrow(/did not answer in time/i)
  }, 20_000)

  it('does not take a bot check for the document', async () => {
    site.set('/check', pageReply('Just a moment...', 'Checking your browser'))
    await expect(web.printPage(`${site.origin}/check`)).rejects.toThrow(/bot check/i)
  })
})
