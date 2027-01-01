import { describe, expect, it } from 'vitest'
import { readPdf } from '../../../../src/features/guidelineTracking/pdfText.js'
import { isOlderEdition, isRewritten, isSameLanguage, judgeDocument, sharedShare, sharesOf, wordsOf } from '../../../../src/features/guidelineTracking/sameDocument.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'
import { REWRITTEN_RULES, RULES_IN_ROMANIAN } from '../../../fixtures/rewrittenRules.js'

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
  })

  it('is very little for a feedback letter that only quotes the title', async () => {
    const letter = ['Access Now response to the EDPB consultation', 'We welcome the Guidelines 03/2022 on deceptive design patterns in social media platform interfaces.', 'Our members ask the Board to go further on enforcement and on fines.', 'We remain available for any further exchange with the Board and its staff.']
    const share = sharedShare(await read([GUIDELINE]), await read([letter]))
    expect(share).toBeLessThan(0.15)
  })

  it('is in between for a heavy rewrite that keeps about a third', async () => {
    const rewrite = [...GUIDELINE.slice(0, 3), 'Each platform shall appoint a design officer for its interfaces.', 'Annual reports on interface design are due every March to the authority.', 'Small platforms may follow a lighter procedure set out in the annex.', 'This replaces the earlier text of the guidelines in full.']
    const share = sharedShare(await read([GUIDELINE]), await read([rewrite]))
    expect(share).toBeGreaterThan(0.15)
    expect(share).toBeLessThan(0.5)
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

describe('judgeDocument: the limits', () => {
  it.each([
    ['likely', 0.5, 0.5, false],
    ['likely', 0.9, 0.25, false],
    ['part', 0.9, 0.24, false],
    ['unsure', 0.49, 0.9, false],
    ['unsure', 0.15, 0, false],
    ['unsure', 0.15, 0.3, false],
    ['unsure', 0.1, 0.5, false],
    ['different', 0.14, 0.49, false],
    ['different', 0.012, 0.265, false],
    ['different', 0.122, 0.159, false],
    ['older', 0.1, 0.5, true],
    ['different', 0.1, 0.3, true],
    ['different', 0.14, 0.14, false],
    ['older', 0.5, 0.5, true],
    ['older', 0.3, 0.8, true],
    ['unsure', 0.3, 0.3, true],
    ['part', 0.9, 0.1, true],
  ] as const)('%s when %d of the saved version is in it and %d of it is in the saved version (older name: %s)', (flag, share, backShare, isOlder) => {
    expect(judgeDocument({ share, backShare, isOlder })).toBe(flag)
  })
})

describe('isOlderEdition', () => {
  const link = (name: string, label: string) => ({ url: `https://a.test/${name}.pdf`, label })
  const V2 = link('code_v2_2024', 'Code, version 2.0')
  it.each([
    [true, 'an earlier version number', link('code_v1', 'Code, version 1.0')],
    [true, 'an earlier year when no number is given', link('code_2022', 'Code')],
    [false, 'a later version', link('code_v3', 'Code, version 3.0')],
    [false, 'a draft of a later version', link('code_v3_draft', 'Code, version 3.0 draft')],
    [false, 'nothing about its edition', link('code', 'Code')],
  ])('is %s for %s', (expected, _, other) => {
    expect(isOlderEdition(other, V2)).toBe(expected)
  })
})

describe('isSameLanguage', () => {
  const words = async (...lines: string[]) => wordsOf(await read([lines]))

  it('knows the same language in other sentences', async () => {
    const [saved, rewritten] = [await words(...GUIDELINE), await words(...REWRITTEN_RULES)]
    expect(sharesOf(saved, rewritten).share).toBeLessThan(0.15)
    expect(isSameLanguage(saved, rewritten)).toBe(true)
  })
  it('knows a translation', async () => {
    expect(isSameLanguage(await words(...GUIDELINE), await words(...RULES_IN_ROMANIAN))).toBe(false)
  })
  it('says no when there is no text', () => {
    expect(isSameLanguage([], ['the'])).toBe(false)
    expect(isSameLanguage(['the'], [])).toBe(false)
  })
})

describe('a PDF that may be a rewritten edition', () => {
  const judge = (share: number, backShare: number, mayBeRewritten: boolean) => judgeDocument({ share, backShare, isOlder: false, mayBeRewritten })

  it('is not called another document when its name fits', () => {
    expect(judge(0.05, 0.05, true)).toBe('unsure')
    expect(judge(0.05, 0.05, false)).toBe('different')
    expect(judge(0.05, 0.3, true)).toBe('unsure')
  })
  it('changes nothing from 15% on', () => {
    expect([judge(0.15, 0, true), judge(0.3, 0.3, true), judge(0.9, 0.9, true), judge(0.9, 0.1, true)]).toEqual(['unsure', 'unsure', 'likely', 'part'])
  })
  it('is told apart from a PDF that is only unsure', () => {
    expect(isRewritten({ flag: 'unsure', share: 0.14, backShare: 0.14 })).toBe(true)
    expect(isRewritten({ flag: 'unsure', share: 0.15, backShare: 0 })).toBe(false)
    expect(isRewritten({ flag: 'unsure', share: 0.05, backShare: 0.49 })).toBe(true)
    expect(isRewritten({ flag: 'unsure', share: 0.05, backShare: 0.5 })).toBe(false)
    expect(isRewritten({ flag: 'different', share: 0.05, backShare: 0.05 })).toBe(false)
    expect(isRewritten({ flag: null, share: null, backShare: null })).toBe(false)
  })
})
