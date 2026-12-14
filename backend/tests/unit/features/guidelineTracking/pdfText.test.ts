import { describe, expect, it } from 'vitest'
import { readPdf, UnreadablePdfError } from '../../../../src/features/guidelineTracking/pdfText.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const textOf = (doc: Awaited<ReturnType<typeof readPdf>>) => doc.lines.map((l) => l.words.map((w) => w.text).join(' '))

describe('readPdf', () => {
  it('reads every line of every page, in order', async () => {
    const doc = await readPdf(buildPdf([textPage(['First line here', 'Second line here']), textPage(['On page two'])]))
    expect(doc.pageCount).toBe(2)
    expect(textOf(doc)).toEqual(['First line here', 'Second line here', 'On page two'])
    expect(doc.lines.map((l) => l.page)).toEqual([1, 1, 2])
  })

  it('places each word on the page as fractions of its size', async () => {
    const doc = await readPdf(buildPdf([[{ text: 'Alpha Beta', x: 119, top: 421, size: 20 }]]))
    const [alpha, beta] = doc.lines[0].words
    expect(alpha.rects[0].x).toBeCloseTo(0.2, 2)
    expect(alpha.rects[0].y).toBeGreaterThan(0.47)
    expect(alpha.rects[0].y + alpha.rects[0].h).toBeLessThan(0.52)
    expect(beta.rects[0].x).toBeGreaterThan(alpha.rects[0].x + alpha.rects[0].w)
    // "Alpha Beta" at 20pt Helvetica is about 98 points wide.
    expect(beta.rects[0].x + beta.rects[0].w).toBeCloseTo(0.2 + 98 / 595, 1)
  })

  it('leaves out running headers, footers and page numbers', async () => {
    const page = (n: number) => textPage([`Rule number ${n} applies to all services.`], { header: 'Safety Code v1.2 | 3 May 2024', footer: `Page ${n} of 4` })
    const doc = await readPdf(buildPdf([1, 2, 3, 4].map(page)))
    expect(textOf(doc)).toEqual([1, 2, 3, 4].map((n) => `Rule number ${n} applies to all services.`))
  })

  it('keeps a heading that repeats in the body of the pages', async () => {
    const doc = await readPdf(buildPdf([1, 2, 3].map((n) => textPage(['Why is this important?', `Reason ${n} is given here.`]))))
    expect(textOf(doc).filter((t) => t === 'Why is this important?')).toHaveLength(3)
  })

  it('drops the page numbers of a table of contents', async () => {
    const doc = await readPdf(buildPdf([textPage(['Contents', '1. Scope ........ 4', '2. Duties ........ 9'])]))
    expect(textOf(doc)).toEqual(['Contents', '1. Scope', '2. Duties'])
  })

  it('joins a word split by a hyphen at the end of a line', async () => {
    const doc = await readPdf(buildPdf([textPage(['Services must protect the infor-', 'mation of every child.'])]))
    const words = doc.lines.flatMap((l) => l.words.map((w) => w.text))
    expect(words).toContain('information')
    expect(doc.lines.flatMap((l) => l.words).find((w) => w.text === 'information')?.rects).toHaveLength(2)
  })

  it('reads Chinese text that relies on a standard character table', async () => {
    const font = '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >> >>] >>'
    const pdf = buildPdf([textPage(['X'])]).toString('latin1').replace('(X) Tj', '<513F7AE55B895168> Tj').replace(/<< \/Type \/Font [^\n]*>>/, font)
    expect(textOf(await readPdf(Buffer.from(pdf, 'latin1')))).toEqual(['儿童安全'])
  })

  it('refuses a file that is not a PDF, and a PDF with no text', async () => {
    await expect(readPdf(Buffer.from('hello'))).rejects.toBeInstanceOf(UnreadablePdfError)
    await expect(readPdf(buildPdf([[]]))).rejects.toThrow(/no readable text/i)
  })
})
