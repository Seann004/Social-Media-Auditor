import { describe, expect, it } from 'vitest'
import { readPdf } from '../../../../src/features/guidelineTracking/pdfText.js'
import { judgeShare, sharedShare } from '../../../../src/features/guidelineTracking/sameDocument.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const read = (pages: string[][]) => readPdf(buildPdf(pages.map((lines) => textPage(lines))))

const GUIDELINE = [
  'Guidelines 03/2022 on deceptive design patterns in social media platform interfaces',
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

describe('sharedShare: how much of the saved version is still in the found PDF', () => {
  it('is all of it for the same text', async () => {
    expect(sharedShare(await read([GUIDELINE]), await read([GUIDELINE]))).toBe(1)
  })

  it('is most of it for a new edition with a sentence changed and one added', async () => {
    const edition = [...GUIDELINE.slice(0, 4), 'Information about processing must be given in clear words that a child understands.', ...GUIDELINE.slice(5), 'Version 2.0 adopted after public consultation.']
    const share = sharedShare(await read([GUIDELINE]), await read([edition]))
    expect(share).toBeGreaterThan(0.8)
    expect(judgeShare(share)).toBe('new_version')
  })

  it('is very little for a feedback letter that only quotes the title', async () => {
    const letter = ['Access Now response to the EDPB consultation', 'We welcome the Guidelines 03/2022 on deceptive design patterns in social media platform interfaces.', 'Our members ask the Board to go further on enforcement and on fines.', 'We remain available for any further exchange with the Board and its staff.']
    const share = sharedShare(await read([GUIDELINE]), await read([letter]))
    expect(share).toBeLessThan(0.15)
    expect(judgeShare(share)).toBe('different')
  })

  it('is in between for a heavy rewrite that keeps about a third', async () => {
    const rewrite = [...GUIDELINE.slice(0, 3), 'Each platform shall appoint a design officer for its interfaces.', 'Annual reports on interface design are due every March to the authority.', 'Small platforms may follow a lighter procedure set out in the annex.', 'This replaces the earlier text of the guidelines in full.']
    const share = sharedShare(await read([GUIDELINE]), await read([rewrite]))
    expect(judgeShare(share)).toBe('unsure')
  })

  it('does not change with case or punctuation', async () => {
    const quiet = GUIDELINE.map((l) => l.toLowerCase().replace(/[.,]/g, ''))
    expect(sharedShare(await read([GUIDELINE]), await read([quiet]))).toBe(1)
  })

  it('does not change with page breaks', async () => {
    expect(sharedShare(await read([GUIDELINE]), await read([GUIDELINE.slice(0, 5), GUIDELINE.slice(5)]))).toBe(1)
  })

  it('is nothing, without failing, for a document with no text', async () => {
    expect(sharedShare(await read([GUIDELINE]), { pageCount: 1, lines: [] })).toBe(0)
  })

  it('compares word by word when the saved version is shorter than three words', async () => {
    expect(sharedShare(await read([['Code']]), await read([['The', 'Code', 'of', 'practice']]))).toBe(1)
  })
})

describe('judgeShare: the limits', () => {
  it('counts half shared as a new version', () => expect(judgeShare(0.5)).toBe('new_version'))
  it('counts just under half as unsure', () => expect(judgeShare(0.49)).toBe('unsure'))
  it('counts exactly 15% as unsure', () => expect(judgeShare(0.15)).toBe('unsure'))
  it('counts under 15% as a different document', () => expect(judgeShare(0.14)).toBe('different'))
})
