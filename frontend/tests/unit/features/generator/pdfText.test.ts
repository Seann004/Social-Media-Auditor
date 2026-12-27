import { describe, expect, it } from 'vitest'
import { cleanPdfText, pageLines } from '../../../../src/features/generator/pdfText'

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
