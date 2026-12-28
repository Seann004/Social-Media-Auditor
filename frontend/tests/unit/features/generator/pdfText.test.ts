import { describe, expect, it } from 'vitest'
import { cleanPdfText, pageLines, sizedPageLines, type PdfLine } from '../../../../src/features/generator/pdfText'

/** The PDF text keeps its lines and loses page furniture before it is sent for extraction. */
const at = (str: string, y: number) => ({ str, hasEOL: false, transform: [1, 0, 0, 1, 72, y] })

describe('pageLines', () => {
  it('starts a new line after a piece marked as ending a line', () => {
    const runs = [{ str: 'Children must', hasEOL: false }, { str: 'verify age.', hasEOL: true }, { str: 'Profiles', hasEOL: false }]
    expect(pageLines(runs)).toEqual(['Children must verify age.', 'Profiles'])
  })

  it('starts a new line when the height on the page changes', () => {
    expect(pageLines([at('First', 700), at('line', 700), at('Second line', 680)])).toEqual(['First line', 'Second line'])
  })

  it('joins pieces without position information with a space', () => {
    expect(pageLines([{ str: 'Children must' }, { str: 'verify age.' }])).toEqual(['Children must verify age.'])
  })

  it('never doubles a space', () => {
    expect(pageLines([{ str: 'a ' }, { str: 'b' }])).toEqual(['a b'])
  })

  it('skips pieces that are not text, and empty pieces', () => {
    const runs = [{ type: 'beginMarkedContent' }, { str: '' }, { str: 'Kept' }, null, 7, { str: '', hasEOL: true }, { str: 'Next' }]
    expect(pageLines(runs)).toEqual(['Kept', 'Next'])
  })
})

/** A letter per page, so body lines differ in words and not only in numbers (numbers are masked for furniture). */
const letter = (n: number) => String.fromCharCode(96 + n)

/** Pages that each have a header line and three body lines. */
const pagesWithHeader = (count: number, header: (n: number) => string) =>
  Array.from({ length: count }, (_, i) => [header(i + 1), `Body ${letter(i + 1)} first.`, `Body ${letter(i + 1)} second.`, `Body ${letter(i + 1)} third.`])

describe('cleanPdfText', () => {
  it('drops a running header found on most pages and keeps the body', () => {
    const text = cleanPdfText(pagesWithHeader(10, (n) => `Adopted ${n}`))
    expect(text).not.toContain('Adopted')
    expect(text).toContain('Body a first.')
    expect(text).toContain('Body j third.')
  })

  it('keeps a heading repeated at the top of only a few pages', () => {
    const fewOf10 = pagesWithHeader(10, (n) => (n <= 2 ? 'Age range Recommendations' : `Plain top ${n}a`))
    expect(cleanPdfText(fewOf10).match(/Age range Recommendations/g)).toHaveLength(2)
    const fewOf20 = pagesWithHeader(20, (n) => (n <= 3 ? 'At a glance' : `Other top ${'x'.repeat(n)}`))
    expect(cleanPdfText(fewOf20).match(/At a glance/g)).toHaveLength(3)
  })

  it('keeps a line in the middle of a page that matches the header', () => {
    const pages = pagesWithHeader(10, (n) => `Adopted ${n}`)
    const middle = ['Adopted 3', 'One.', 'Two.', 'Three.', 'Adopted 99', 'Four.', 'Five.', 'Six.']
    const text = cleanPdfText([...pages.slice(0, 9), middle])
    expect(text).toContain('Adopted 99')
    expect(text).not.toContain('Adopted 3')
  })

  it('drops a bare page number at the foot of every page', () => {
    const pages = [1, 2, 3, 4].map((n) => [`Rule ${letter(n)} one.`, `Rule ${letter(n)} two.`, `Rule ${letter(n)} three.`, `Rule ${letter(n)} four.`, String(n)])
    expect(cleanPdfText(pages)).toBe(pages.map((p) => p.slice(0, 4).join('\n')).join('\n\n'))
  })

  it('keeps a footnote number found at the foot of one page, with its footnote text', () => {
    const pages = [1, 2, 3, 4].map((n) => [`Rule ${letter(n)} one.`, `Rule ${letter(n)} two.`, `Rule ${letter(n)} three.`, `Rule ${letter(n)} four.`])
    const withNote = [...pages.slice(0, 2), [...pages[2], '11', 'GDPR, Recital 38.'], pages[3]]
    const text = cleanPdfText(withNote)
    expect(text).toContain('Rule c four.\n11\nGDPR, Recital 38.')
  })

  it('joins a word split by a hyphen at a line end, keeping the hyphen', () => {
    expect(cleanPdfText([['Provide design architecture which is high-', 'privacy by default.']])).toBe(
      'Provide design architecture which is high-privacy by default.',
    )
  })

  it('does not join a dash after a space, or a line that starts with a capital', () => {
    expect(cleanPdfText([['risk -', 'based']])).toBe('risk -\nbased')
    expect(cleanPdfText([['UK-', 'Based']])).toBe('UK-\nBased')
  })

  it('separates pages with a blank line and leaves out empty pages', () => {
    expect(cleanPdfText([['Page one.'], [], ['Page three.']])).toBe('Page one.\n\nPage three.')
  })
})

/** A piece of text in a given type size (points), on a given height of the page. */
const sized = (str: string, size: number, y: number) => ({ str, hasEOL: false, transform: [size, 0, 0, size, 72, y] })
const body = (text: string): PdfLine => ({ text, size: 11 })
const small = (text: string): PdfLine => ({ text, size: 9 })

describe('sizedPageLines', () => {
  it('gives a line the size of most of its characters', () => {
    const lines = sizedPageLines([sized('Providers must verify', 11, 700), sized('35', 7, 700), sized('the age of users.', 11, 700)])
    expect(lines).toEqual([{ text: 'Providers must verify 35 the age of users.', size: 11 }])
  })

  it('gives the same texts as pageLines', () => {
    const runs = [sized('First', 11, 700), sized('line', 11, 700), sized('Second line', 9, 680)]
    expect(sizedPageLines(runs).map((line) => line.text)).toEqual(pageLines(runs))
  })
})

describe('cleanPdfText: footnotes', () => {
  it('drops a footnote marker set in small type, and keeps a number in body type', () => {
    expect(cleanPdfText([[body('Providers must verify'), small('35'), body('the age of users.')]])).toBe('Providers must verify\nthe age of users.')
    expect(cleanPdfText([[body('Providers must verify'), body('35'), body('the age of users.')]])).toBe('Providers must verify\n35\nthe age of users.')
  })

  it('moves a footnote block at the foot of a page after all pages, so a passage runs on across the page break', () => {
    const pages = [
      [body('Providers must verify'), small('35 Art. 8.'), small('36 Rec. 38.')],
      [body('the age of every user.'), small('37 Art. 12.')],
    ]
    expect(cleanPdfText(pages)).toBe(
      'Providers must verify\n\nthe age of every user.\n\nFootnotes\n35 Art. 8.\n36 Rec. 38.\n37 Art. 12.',
    )
  })

  it('drops a small-type running footer as page furniture instead of moving it to the footnotes', () => {
    const pages = [1, 2, 3, 4].map((n) => [body(`Rule ${letter(n)} one is long enough.`), body(`Rule ${letter(n)} two is long enough.`), small(`Guidelines 03/2022 | page ${n}`)])
    expect(cleanPdfText(pages)).not.toContain('Guidelines 03/2022')
    expect(cleanPdfText(pages)).not.toContain('Footnotes')
  })

  it('keeps a page set entirely in small type where it is', () => {
    const pages = [[body('Rule one.')], [small('Table: age band'), small('Under 13')], [body('Rule two.')]]
    expect(cleanPdfText(pages)).toBe('Rule one.\n\nTable: age band\nUnder 13\n\nRule two.')
  })

  it('keeps small lines that come before body text at the foot of a page', () => {
    expect(cleanPdfText([[body('Rule one.'), small('A small note.'), body('Rule two.')]])).toBe('Rule one.\nA small note.\nRule two.')
  })

  it('gives the same text as plain lines when nothing is set in smaller type', () => {
    const texts = [['Rule a one.', 'Rule a two.'], ['Rule b one.', '12']]
    expect(cleanPdfText(texts.map((page) => page.map(body)))).toBe(cleanPdfText(texts))
  })
})
