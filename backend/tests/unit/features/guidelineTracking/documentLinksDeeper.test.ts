import { describe, expect, it } from 'vitest'
import {
  findFileLikeLinks,
  mergeDocuments,
  rankDocuments,
  pickPagesToVisit,
  stableAddress,
  type DocumentLink,
  type PageLink,
} from '../../../../src/features/guidelineTracking/documentLinks.js'

const firstChoice = (...args: Parameters<typeof rankDocuments>) => { const { current, candidates } = rankDocuments(...args); return candidates[0] ?? current }

const SITE = 'https://www.esafety.test'
const PAGE = `${SITE}/industry/basic-online-safety-expectations`
const main = (url: string, text: string): PageLink => ({ url, text, inMain: true })
const menu = (url: string, text: string): PageLink => ({ url, text, inMain: false })

describe('stableAddress', () => {
  it('leaves out a long changing v number, so two visits give the same address', () => {
    const a = `${SITE}/sites/default/files/BOSE-guidance.pdf?v=1797802739784`
    const b = `${SITE}/sites/default/files/BOSE-guidance.pdf?v=1797802743419`
    expect(stableAddress(a)).toBe(`${SITE}/sites/default/files/BOSE-guidance.pdf`)
    expect(stableAddress(a)).toBe(stableAddress(b))
  })

  it('leaves out timestamp-style parts too', () => {
    for (const name of ['t', 'ts', '_', 'cb', 'cachebuster', 'timestamp']) {
      expect(stableAddress(`${SITE}/a.pdf?${name}=1797802739784`)).toBe(`${SITE}/a.pdf`)
    }
  })

  it('keeps a short v, which is a real version, and other parts', () => {
    expect(stableAddress(`${SITE}/a.pdf?v=2`)).toBe(`${SITE}/a.pdf?v=2`)
    expect(stableAddress(`${SITE}/getfile?id=55&lang=en&v=1797802739784`)).toBe(`${SITE}/getfile?id=55&lang=en`)
  })

  it('drops a #part, and keeps an address with no query as it is', () => {
    expect(stableAddress(`${SITE}/a.pdf`)).toBe(`${SITE}/a.pdf`)
    expect(stableAddress(`${SITE}/a.pdf#page=3`)).toBe(`${SITE}/a.pdf`)
  })

  it('gives back text that is not an address unchanged', () => {
    expect(stableAddress('not an address')).toBe('not an address')
  })
})

describe('rankDocuments, first choice with a changing v number', () => {
  const tracked = { url: `${SITE}/files/BOSE-regulatory-guidance.pdf?v=1111111111111`, label: 'Basic Online Safety Expectations Regulatory Guidance' }
  const known = [stableAddress(tracked.url), stableAddress(`${SITE}/files/BOSE-regulatory-guidance-2023.pdf?v=1111111111111`)]

  it('stays with the tracked document, not an older edition named more alike', () => {
    const documents = [
      { url: `${SITE}/files/BOSE-regulatory-guidance-2023.pdf?v=2222222222222`, label: 'Basic Online Safety Expectations Regulatory Guidance 2023' },
      { url: `${SITE}/files/BOSE-regulatory-guidance.pdf?v=2222222222222`, label: 'BOSE regulatory guidance (updated)' },
    ]
    expect(firstChoice(documents, tracked, known)?.url).toBe(documents[1].url)
  })
})

describe('pickPagesToVisit', () => {
  const links: PageLink[] = [
    menu(`${SITE}/about`, 'About us'),
    main(`${SITE}/industry`, 'Industry'),
    main(`${SITE}/industry/regulatory-guidance`, 'Regulatory guidance'),
    main('https://elsewhere.test/news', 'Regulatory guidance news'),
    main(`${SITE}/files/report.pdf`, 'Report'),
    main(`${PAGE}#guidance`, 'Guidance'),
    main(`${SITE}/industry`, 'Industry again'),
    main('mailto:hello@esafety.test', 'Write to us'),
    main('javascript:void(0)', 'Open'),
  ]

  it('keeps same-site pages from the main part, each once, never PDFs or the page itself', () => {
    const picked = pickPagesToVisit(links, PAGE, ['EDPD'])
    expect(picked.map((l) => l.url)).toEqual([`${SITE}/industry`, `${SITE}/industry/regulatory-guidance`])
  })

  it('puts pages whose name fits the guideline first', () => {
    const picked = pickPagesToVisit(links, PAGE, ['Basic Online Safety Expectations: regulatory guidance'])
    expect(picked[0].url).toBe(`${SITE}/industry/regulatory-guidance`)
  })

  it('uses all links when the page has no main part', () => {
    const picked = pickPagesToVisit([menu(`${SITE}/a`, 'A'), menu(`${SITE}/b`, 'B')], PAGE, [])
    expect(picked.map((l) => l.url)).toEqual([`${SITE}/a`, `${SITE}/b`])
  })

  it('picks at most 10', () => {
    const many = Array.from({ length: 15 }, (_, i) => main(`${SITE}/page-${i}`, `Page ${i}`))
    expect(pickPagesToVisit(many, PAGE, [])).toHaveLength(10)
  })
})

describe('findFileLikeLinks', () => {
  it('finds links that look like files but do not say PDF, each once, in page order', () => {
    const found = findFileLikeLinks([
      main(`${SITE}/about`, 'About'),
      main(`${SITE}/node/12`, 'Download the code'),
      main(`${SITE}/node/13`, 'File'),
      main(`${SITE}/node/14`, 'Attachment 1'),
      main(`${SITE}/download/77`, 'Code'),
      main(`${SITE}/attachment/78`, 'Code'),
      main(`${SITE}/file/79`, 'Code'),
      main(`${SITE}/getdoc?id=80`, 'Code'),
      main(`${SITE}/getdoc?file=81`, 'Code'),
      main(`${SITE}/getdoc?file=81`, 'Code again'),
      main(`${SITE}/files/code.pdf`, 'Download'),
      main(`${SITE}/node/15`, 'Code (PDF, 2 MB)'),
    ], PAGE)
    expect(found.map((d) => d.url)).toEqual([
      `${SITE}/node/12`, `${SITE}/node/13`, `${SITE}/node/14`, `${SITE}/download/77`,
      `${SITE}/attachment/78`, `${SITE}/file/79`, `${SITE}/getdoc?id=80`, `${SITE}/getdoc?file=81`,
    ])
    expect(found[0].label).toBe('Download the code')
  })

  it('finds at most 20', () => {
    const many = Array.from({ length: 30 }, (_, i) => main(`${SITE}/download/${i}`, 'Download'))
    expect(findFileLikeLinks(many, PAGE)).toHaveLength(20)
  })
})

describe('mergeDocuments', () => {
  const on = (url: string, title: string) => ({ url, title })
  const typed: DocumentLink[] = [{ url: `${SITE}/a.pdf`, label: 'A' }]
  const deeperOne: DocumentLink[] = [
    { url: `${SITE}/a.pdf`, label: 'A again', foundOn: on(`${SITE}/one`, 'One') },
    { url: `${SITE}/b.pdf?v=1111111111111`, label: 'B', foundOn: on(`${SITE}/one`, 'One') },
  ]
  const deeperTwo: DocumentLink[] = [
    { url: `${SITE}/b.pdf?v=2222222222222`, label: 'B again', foundOn: on(`${SITE}/two`, 'Two') },
    { url: `${SITE}/c.pdf`, label: 'C', foundOn: on(`${SITE}/two`, 'Two') },
  ]

  it('lists each document once, the typed page first, then each deeper page in turn', () => {
    expect(mergeDocuments([typed, deeperOne, deeperTwo])).toEqual([
      { url: `${SITE}/a.pdf`, label: 'A' },
      { url: `${SITE}/b.pdf?v=1111111111111`, label: 'B', foundOn: on(`${SITE}/one`, 'One') },
      { url: `${SITE}/c.pdf`, label: 'C', foundOn: on(`${SITE}/two`, 'Two') },
    ])
  })
})
