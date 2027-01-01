import { describe, expect, it } from 'vitest'
import { printedDate } from '../../../../src/features/guidelineTracking/editionDate.js'
import type { PdfText } from '../../../../src/features/guidelineTracking/types.js'

const TODAY = '2027-01-01'

/** A document whose lines are these, one word per space. */
function docOf(...lines: string[]): PdfText {
  return {
    pageCount: 1,
    lines: lines.map((line, i) => ({
      page: 1, size: 0.01, top: i, bottom: i + 1,
      words: line.split(/\s+/).filter(Boolean).map((text) => ({ text, key: text.toLowerCase(), rects: [] })),
    })),
  }
}

describe('the publication date printed on a document', () => {
  it('reads the adoption date of an EDPB guideline', () => {
    expect(printedDate(docOf('Guidelines 03/2022 on deceptive design patterns', 'Version 2.0', 'Adopted on 14 February 2023'), TODAY)).toBe('2023-02-14')
  })
  it('takes the date of publication, not the date of enforcement', () => {
    expect(printedDate(docOf('Risk Mitigation Code', 'Date of Enforcement: 1 June 2026', 'Date of Publication: 22 May 2026'), TODAY)).toBe('2026-05-22')
  })
  it('takes a plain date, not the effective date', () => {
    expect(printedDate(docOf('Child Protection Code', 'Effective Date: 1 June 2026', 'Date: 22 May 2026'), TODAY)).toBe('2026-05-22')
  })
  it('has no date when only an effective date is printed', () => {
    expect(printedDate(docOf('Some Code', 'Effective Date: 1 June 2026', 'Comes into force on 2 June 2026'), TODAY)).toBeNull()
  })
  it('reads a date written month first', () => {
    expect(printedDate(docOf('Published March 14, 2022'), TODAY)).toBe('2022-03-14')
  })
  it('keeps only the month when no day is printed', () => {
    expect(printedDate(docOf('Published: March 2022'), TODAY)).toBe('2022-03')
  })
  it('reads a date written in numbers', () => {
    expect(printedDate(docOf('Issued 2022-03-14'), TODAY)).toBe('2022-03-14')
  })
  it('has no date when none is printed', () => {
    expect(printedDate(docOf('Age appropriate design: a code of practice for online services', 'Contents', 'About this code'), TODAY)).toBeNull()
  })
  it('passes over a date after today and takes the next one', () => {
    expect(printedDate(docOf('Published 3 March 2027', 'Adopted on 14 March 2022'), TODAY)).toBe('2022-03-14')
    expect(printedDate(docOf('Published 3 March 2027'), TODAY)).toBeNull()
  })
  it('reads only the opening pages', () => {
    const filler = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} explains one of the patterns in plain words for readers`)
    expect(printedDate(docOf('Guidelines on patterns', ...filler, 'Adopted on 14 March 2022'), TODAY)).toBeNull()
  })
  it('passes over a date with no word of publication near it', () => {
    expect(printedDate(docOf('As discussed at the 14 March 2022 meeting of the board'), TODAY)).toBeNull()
  })
  it('passes over a date that does not exist', () => {
    expect(printedDate(docOf('Adopted on 31 February 2022'), TODAY)).toBeNull()
  })
})
