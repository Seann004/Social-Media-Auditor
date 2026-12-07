import { describe, it, expect } from 'vitest'
import { MAX_CHARS_PER_PASSAGE, MAX_WORDS_PER_PASSAGE } from '../../../../src/features/evidence/config.js'
import { splitIntoPassages, splitControlLines, extractControlLines } from '../../../../src/features/evidence/passages.js'
import { isQuoteVerified, normaliseForMatch } from '../../../../src/features/evidence/quotes.js'
import { classifyAccess } from '../../../../src/features/evidence/access.js'

type AccessInput = Parameters<typeof classifyAccess>[0]

const words = (n: number): string => Array.from({ length: n }, (_, i) => `word${i}`).join(' ')
const longArticle = words(400)

function access(overrides: Partial<AccessInput> = {}) {
  return classifyAccess({
    httpStatus: 200,
    finalUrl: 'https://example.com/privacy',
    title: 'Privacy policy',
    text: longArticle,
    hasPasswordField: false,
    timedOut: false,
    navigationError: false,
    ...overrides,
  })
}

describe('splitIntoPassages', () => {
  it('splits on paragraphs and sentences, and cuts a single sentence that is longer than maxWords', () => {
    const sentence = (n: number) => `${words(n)}.`
    const text = `${sentence(6)} ${sentence(6)}

${sentence(6)}

${sentence(30)}`
    const passages = splitIntoPassages(text, 10)
    expect(passages.length).toBeGreaterThan(1)
    for (const p of passages) expect(p.split(/\s+/).length).toBeLessThanOrEqual(10)
    expect(passages.join(' ').split(/\s+/).length).toBe(48)
  })

  it('never makes a passage over the word or character cap, whatever the text looks like', () => {
    const noSentenceEnd = words(5000)
    const oneHugeWord = 'x'.repeat(18_000)
    const spacedLongWords = Array.from({ length: 400 }, () => 'internationalization').join(' ')
    for (const text of [noSentenceEnd, oneHugeWord, spacedLongWords, `${oneHugeWord}. Short one here.`]) {
      const passages = splitIntoPassages(text)
      expect(passages.length).toBeGreaterThan(0)
      for (const p of passages) {
        expect(p.split(/\s+/).length).toBeLessThanOrEqual(MAX_WORDS_PER_PASSAGE)
        expect(p.length).toBeLessThanOrEqual(MAX_CHARS_PER_PASSAGE)
      }
      // Nothing is lost, only cut.
      expect(passages.join('').replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''))
    }
  })

  it('cuts a long run of control lines between lines', () => {
    const lines = Array.from({ length: 400 }, (_, i) => `checkbox "Setting number ${i} for the account" [checked]`).join('\n')
    const chunks = splitControlLines(lines)
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(MAX_CHARS_PER_PASSAGE)
    expect(chunks.join('\n')).toBe(lines)
  })

  it('returns [] for empty or whitespace-only text', () => {
    expect(splitIntoPassages('  \n ')).toEqual([])
  })

  it('keeps short text as one passage', () => {
    expect(splitIntoPassages('Hello there. General Kenobi.')).toEqual(['Hello there. General Kenobi.'])
  })
})

describe('extractControlLines', () => {
  it('keeps only checkbox, switch, radio, combobox lines with their state', () => {
    expect(
      extractControlLines('- heading "Settings"\n- checkbox "Private account" [checked]\n- link "Help"'),
    ).toBe('checkbox "Private account" [checked]')
  })

  it('keeps all four control kinds, one per line', () => {
    const out = extractControlLines(
      '  - switch "Dark" [checked]\n  - radio "A"\n  - combobox "Age": 13\n  - button "Save"',
    )
    expect(out).toBe('switch "Dark" [checked]\nradio "A"\ncombobox "Age": 13')
  })
})

describe('isQuoteVerified', () => {
  it('verifies across spacing and curly-quote differences', () => {
    expect(isQuoteVerified('users’ data  is kept', "Our users' data is kept safe.")).toBe(true)
  })
  it('is case sensitive', () => {
    expect(isQuoteVerified('Users data is kept', 'users data is kept')).toBe(false)
  })
  it('rejects quotes shorter than 3 words', () => {
    expect(isQuoteVerified('the', 'the policy')).toBe(false)
  })
  it('rejects a quote that ends mid-word', () => {
    expect(isQuoteVerified('we do not', 'We... we do nothing about it')).toBe(false)
    expect(isQuoteVerified('users share data', 'users share database')).toBe(false)
  })
  it('rejects a quote that starts mid-word', () => {
    expect(isQuoteVerified('ata is kept', 'data is kept')).toBe(false)
  })
  it('accepts a quote followed by punctuation', () => {
    expect(isQuoteVerified('data is kept', 'data is kept.')).toBe(true)
  })
  it('finds a later valid match after a mid-word first hit', () => {
    expect(isQuoteVerified('we do not', 'we do nothing. we do not share')).toBe(true)
  })
  it('rejects punctuation-only quotes', () => {
    expect(isQuoteVerified('... ... ...', 'wait ... ... ... what')).toBe(false)
    expect(isQuoteVerified('- - -', 'a - - - b')).toBe(false)
  })
  it('rejects text not in the passage', () => {
    expect(isQuoteVerified('we verify every age', 'no such text')).toBe(false)
  })
  describe('a quote with a part left out ("..." or "…")', () => {
    const passage = 'You may prefer to keep it hidden. Display the app you post from. The choice is now made from your profile.'
    it('verifies it when every part is in the passage, in order', () => {
      expect(isQuoteVerified('you may prefer to keep it hidden. ... The choice is now made from your profile.', passage.replace('You', 'you'))).toBe(true)
      expect(isQuoteVerified('You may prefer to keep it hidden.… The choice is now made', passage)).toBe(true)
    })
    it('rejects it when a part is not in the passage', () => {
      expect(isQuoteVerified('You may prefer to keep it hidden. ... The choice is never made', passage)).toBe(false)
    })
    it('rejects it when the parts are in the wrong order', () => {
      expect(isQuoteVerified('The choice is now made ... You may prefer to keep', passage)).toBe(false)
    })
    it('rejects it when a part is shorter than 3 words', () => {
      expect(isQuoteVerified('You may prefer to keep it hidden ... profile', passage)).toBe(false)
    })
    it('rejects a cut that starts mid-sentence, as it could change the meaning', () => {
      const p = 'Sensitive content filter is not turned on for teens. Location sharing is turned on for teens.'
      expect(isQuoteVerified('Sensitive content filter is ... turned on for teens', p)).toBe(false)
    })
    it('rejects a cut that leaves out a negation', () => {
      const p = 'Location sharing is on. It is not. Turned off for teens by default.'
      expect(isQuoteVerified('Location sharing is on. ... Turned off for teens by default.', p)).toBe(false)
    })
    it('verifies a quote with only a leading or trailing "..."', () => {
      expect(isQuoteVerified('...The choice is now made from your profile.', passage)).toBe(true)
      expect(isQuoteVerified('You may prefer to keep it …', passage)).toBe(true)
    })
    it('still checks each part on word boundaries', () => {
      expect(isQuoteVerified('may prefer to keep it hid ... The choice is now', passage)).toBe(false)
    })
  })
})

describe('normaliseForMatch', () => {
  it('maps curly quotes and dashes, collapses whitespace, keeps case', () => {
    expect(normaliseForMatch('“A”  –  B\n\tC’s')).toBe('"A" - B C\'s')
  })
  it('is self-contained so it can be serialised into the browser', () => {
    const rebuilt = new Function(`return (${normaliseForMatch.toString()})`)()
    expect(rebuilt('“x”  y')).toBe('"x" y')
  })
})

describe('classifyAccess', () => {
  it.each<[Partial<AccessInput>, string]>([
    [{}, 'ok'],
    [{ httpStatus: 500 }, 'error'],
    [{ navigationError: true, httpStatus: null }, 'error'],
    [{ httpStatus: 403 }, 'blocked'],
    [{ timedOut: true }, 'timeout'],
    [{ finalUrl: 'https://x.com/accounts/login?next=/settings' }, 'login_required'],
    [{ hasPasswordField: true, text: 'Log in Password' }, 'login_required'],
    [{ title: 'Just a moment...', text: 'Verify you are human' }, 'blocked'],
    [{ hasPasswordField: true, text: longArticle }, 'ok'],
  ])('classifies %j as %s', (overrides, expected) => {
    expect(access(overrides).status).toBe(expected)
  })

  it('gives a detail for non-ok results and null for ok', () => {
    expect(access().detail).toBeNull()
    expect(access({ httpStatus: 500 }).detail).toContain('500')
  })
})
