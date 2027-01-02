import { describe, expect, it } from 'vitest'
import { compareDocuments } from '../../../../src/features/guidelineTracking/compare.js'
import { readPdf } from '../../../../src/features/guidelineTracking/pdfText.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const read = (...pages: string[][]) => readPdf(buildPdf(pages.map((p) => textPage(p))))

const BASE = [
  '1. Scope',
  '',
  '1.1 This code applies to every online service used by children.',
  '',
  '1.2 Services should verify the age of each user before sign-up.',
  '',
  '2. Privacy',
  '',
  '2.1 Accounts of children are private by default.',
  '',
  '2.2 Location sharing is switched off for children under 16.',
]
const swap = (from: string, to: string) => BASE.map((l) => (l === from ? to : l))

describe('compareDocuments', () => {
  it('finds nothing in two copies of the same text', async () => {
    const result = await compareDocuments(await read(BASE), await read(BASE))
    expect(result.changes).toEqual([])
    expect(result.counts).toEqual({ added: 0, removed: 0, modified: 0, moved: 0 })
  })

  it('finds nothing when the same text is only laid out differently', async () => {
    const flowed = ['1.1 This code applies to every online service used by children and by their parents.', '', '1.2 It starts today.']
    const wrapped = ['1.1 This code applies to every online', 'service used by children and by', 'their parents.', '', '1.2 It starts today.']
    expect((await compareDocuments(await read(flowed), await read(wrapped))).changes).toEqual([])
    expect((await compareDocuments(await read(flowed), await read(flowed.slice(0, 1), flowed.slice(2)))).changes).toEqual([])
  })

  it('shows one reworded word, with its clause', async () => {
    const after = swap(BASE[4], '1.2 Services must verify the age of each user before sign-up.')
    const { changes, counts } = await compareDocuments(await read(BASE), await read(after))
    expect(counts).toEqual({ added: 0, removed: 0, modified: 1, moved: 0 })
    expect(changes[0]).toMatchObject({ type: 'modified', clause: '1.2' })
    expect(changes[0].parts.filter((p) => p.op !== 'same')).toEqual([
      { op: 'removed', text: 'should' },
      { op: 'added', text: 'must' },
    ])
    expect(changes[0].before?.rects.filter((r) => r.strong)).toHaveLength(1)
    expect(changes[0].after?.rects.filter((r) => r.strong)).toHaveLength(1)
    expect(changes[0].after?.page).toBe(1)
  })

  describe('which changed words belong together', () => {
    const partsOf = (boxes: readonly { strong?: boolean; part?: number }[] = []) => [...new Set(boxes.filter((b) => b.strong !== false).map((b) => b.part))]

    it('numbers each changed bit of a sentence the same in both documents', async () => {
      const after = swap(BASE[4], '1.2 Services must verify the age of each person before sign-up.')
      const [change] = (await compareDocuments(await read(BASE), await read(after))).changes
      expect(partsOf(change.before?.rects)).toEqual([0, 1])
      expect(partsOf(change.after?.rects)).toEqual([0, 1])
      expect(change.after?.rects.filter((r) => !r.strong).every((r) => r.part === undefined)).toBe(true)
    })

    it('gives a gap mark the number of the words that are missing there', async () => {
      const after = swap(BASE[4], '1.2 Services must verify the exact age of each user before sign-up.')
      const [change] = (await compareDocuments(await read(BASE), await read(after))).changes
      expect(partsOf(change.before?.rects)).toEqual([0])
      expect(change.carets).toMatchObject([{ side: 'before', part: 1 }])
      expect(partsOf(change.after?.rects)).toEqual([0, 1])
    })

    it('numbers the changed words of text that moved', async () => {
      const { changes } = await compareDocuments(await read([LONG_RULE, '', ...BASE]), await read([...BASE, '', LONG_RULE_NOW]))
      expect(partsOf(changes[0].after?.rects)).toEqual([0, 1])
      expect(partsOf(changes[0].carets)).toEqual([0, 1])
    })

    it('gives no number to text that came as a whole', async () => {
      const [change] = (await compareDocuments(await read(BASE), await read([...BASE, '', '2.3 Ads are never shown to children.']))).changes
      expect(change.type).toBe('added')
      expect(partsOf(change.after?.rects)).toEqual([undefined])
    })
  })

  it('shows a changed number', async () => {
    const after = swap(BASE[10], '2.2 Location sharing is switched off for children under 18.')
    const { changes } = await compareDocuments(await read(BASE), await read(after))
    expect(changes).toHaveLength(1)
    expect(changes[0].parts.filter((p) => p.op !== 'same').map((p) => p.text)).toEqual(['16.', '18.'])
  })

  it('shows an added clause on the new side only', async () => {
    const after = [...BASE, '', '2.3 Services must publish a yearly transparency report about child safety.']
    const { changes } = await compareDocuments(await read(BASE), await read(after))
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ type: 'added', clause: '2.3', before: null })
    expect(changes[0].after?.text).toContain('transparency report')
  })

  it('cuts a long new passage where its paragraphs start, so that each practice of a list stands alone', async () => {
    const practice = (name: string) => [`${name}: the service should make this easy to find on every screen`, 'of the app, and should explain it in words that a child can', 'understand without any help from a parent or from a teacher.', '']
    const annex = ['3. Annex', '', ...practice('Shortcuts'), ...practice('Bulk options'), ...practice('Contact details'), ...practice('Definitions')]
    const { changes, counts } = await compareDocuments(await read(BASE), await read([...BASE, '', ...annex]))
    expect(changes.map((c) => c.after?.text.split(' ').slice(0, 2).join(' '))).toEqual(['3. Annex', 'Shortcuts: the', 'Bulk options:', 'Contact details:', 'Definitions: the'])
    expect(changes.every((c) => c.type === 'added' && c.clause === '3')).toBe(true)
    expect(counts.added).toBe(5)
    const gone = await compareDocuments(await read([...BASE, '', ...annex]), await read(BASE))
    expect(gone.counts).toEqual({ added: 0, removed: 5, modified: 0, moved: 0 })
  })

  it('keeps a short new passage in one piece', async () => {
    const { changes } = await compareDocuments(await read(BASE), await read([...BASE, '', '3. Reports', '', 'Reports are read by a person. They get an answer.']))
    expect(changes).toHaveLength(1)
  })

  it('shows a removed clause on the old side only', async () => {
    const after = BASE.filter((l) => !l.startsWith('2.1'))
    const { changes } = await compareDocuments(await read(BASE), await read(after))
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ type: 'removed', clause: '2.1', after: null })
  })

  const LONG_RULE = '3.9 Every service must name one person who answers for the safety of children.'
  const LONG_RULE_NOW = '3.9 Every large service must name one person who answers for the safety of all children.'

  it('calls a passage that went elsewhere and was reworded one moved change, with its changed words', async () => {
    const { changes, counts, rows } = await compareDocuments(await read([LONG_RULE, '', ...BASE]), await read([...BASE, '', LONG_RULE_NOW]))
    expect(counts).toEqual({ added: 0, removed: 0, modified: 0, moved: 1 })
    expect(changes[0].parts.filter((p) => p.op !== 'same')).toEqual([{ op: 'added', text: 'large' }, { op: 'added', text: 'all' }])
    expect(changes[0].after?.rects.some((r) => r.strong)).toBe(true)
    expect(changes[0].before?.text).toBe(LONG_RULE)
    expect(rows.every((r) => r.changeId === null || changes.some((c) => c.id === r.changeId))).toBe(true)
  })

  it('uses a new passage for one old passage only', async () => {
    const twice = [LONG_RULE, '', '1. Middle', '', LONG_RULE, '', ...BASE]
    const { counts } = await compareDocuments(await read(twice), await read(['1. Middle', '', ...BASE, '', LONG_RULE_NOW]))
    expect(counts).toMatchObject({ moved: 1, removed: 1, added: 0 })
  })

  it('says how much of the old text is still in its place', async () => {
    expect((await compareDocuments(await read(BASE), await read(BASE))).inPlace).toBe(1)
    const other = ['Bread is baked from flour and water in a hot oven.', '', 'Let the dough rest for an hour under a cloth.']
    expect((await compareDocuments(await read(BASE), await read(other))).inPlace).toBeLessThan(0.1)
    const movedAway = await compareDocuments(await read([LONG_RULE, '', ...BASE]), await read([...BASE, '', LONG_RULE]))
    expect(movedAway.inPlace).toBeGreaterThan(0.6)
    expect(movedAway.inPlace).toBeLessThan(1)
    // The same words, cut into sentences in another way.
    const [long, cut] = [['Records are kept for a year', 'Staff check them every month'], ['Records are kept for a year', '', '', 'Staff check them every month']]
    expect((await compareDocuments(await read(long), await read(cut))).inPlace).toBe(1)
  })

  it('calls a clause that only changed place moved, not removed and added', async () => {
    const moved = '3.9 Every service must name one person who answers for the safety of children.'
    const before = [moved, '', ...BASE]
    const after = [...BASE, '', moved]
    const { counts } = await compareDocuments(await read(before), await read(after))
    expect(counts).toEqual({ added: 0, removed: 0, modified: 0, moved: 1 })
  })

  it('ignores a new bullet symbol', async () => {
    const list = (mark: string) => ['Services must:', '', `${mark} keep records of every report;`, '', `${mark} answer within two days.`]
    expect((await compareDocuments(await read(list('-')), await read(list('\x95')))).changes).toEqual([])
  })

  it('ignores footnote marks that were only renumbered', async () => {
    const marked = (n: string) => [[
      { text: 'Services keep children safe.', top: 100, x: 72, size: 11 },
      { text: n, top: 96, x: 214, size: 6 },
      { text: 'Reports are answered quickly.', top: 114, x: 72, size: 11 },
    ]]
    expect((await compareDocuments(await readPdf(buildPdf(marked('2'))), await readPdf(buildPdf(marked('4'))))).changes).toEqual([])
  })

  it('reads a sentence on over a footnote at the bottom of the page', async () => {
    const note = { text: 'See the Act for the full list of services.', top: 700, size: 8 }
    const split = buildPdf([[...textPage(['Every service that children use must', 'check its design with']), note], textPage(['children before it is launched.'])])
    const whole = buildPdf([[...textPage(['Every service that children use must', 'check its design with', 'children before it is launched.']), note]])
    expect((await compareDocuments(await readPdf(split), await readPdf(whole))).changes).toEqual([])
  })

  it('reads a sentence on over a page break that follows a colon', async () => {
    const whole = [['The right to be heard on social media:', 'data subject rights apply to every child.']]
    expect((await compareDocuments(await read(...whole), await read([whole[0][0]], [whole[0][1]]))).changes).toEqual([])
  })

  it('labels a changed footnote as one', async () => {
    const withNote = (text: string) => buildPdf([[...textPage(BASE), { text, top: 700, size: 8 }]])
    const { changes } = await compareDocuments(await readPdf(withNote('See section 3 of the Act.')), await readPdf(withNote('See section 9 of the Act.')))
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ type: 'modified', clause: 'Footnote' })
  })

  it('does not take a wrapped "(c)" for a new list entry', async () => {
    const a = ['1.1 This follows from Article 5 (a),', '(c) and (d) of the law on data.']
    const b = ['1.1 This follows from Article 5 (a), (c) and (d) of the law on data.']
    const { changes } = await compareDocuments(await read(a), await read([b[0].replace('law on data', 'law on privacy')]))
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ type: 'modified', clause: '1.1' })
  })

  it('knows a numbered heading without a dot by its place in the count', async () => {
    const part = (n: string, title: string, rule: string) => [`${n} ${title}`, '', rule, '']
    const before = [...part('1', 'Scope', 'This code applies to all services.'), ...part('2', 'Adverts shown to children', 'Adverts for gambling are never shown.')]
    const after = [...before.slice(0, 4), ...part('2', 'Chatbots', 'A chatbot says that it is not a person.'), ...part('3', 'Adverts shown to children', 'Adverts for gambling are never shown.')]
    const { changes } = await compareDocuments(await read(before), await read(after))
    expect(changes.map((c) => [c.type, c.clause])).toEqual([['added', '2'], ['modified', '3']])
  })

  it('does not take a date or an amount for a heading', async () => {
    const text = (rule: string) => ['1 Scope', '', 'The code starts on', '', '30 June 2025', '', rule]
    const { changes } = await compareDocuments(await read(text('Services keep records.')), await read(text('Services must keep records.')))
    expect(changes.map((c) => c.clause)).toEqual(['1'])
  })

  it.each([
    'Article 34 GDPR in conjunction with Article 12 says more.',
    'Article 26 of the law says more.',
    'Article 33 (3) (b) to (d) of the law says more.',
  ])('does not take a law that is only mentioned for a heading: %s', async (line) => {
    const text = (rule: string) => ['3.1 This follows from the duties under', line, '', rule]
    const { changes } = await compareDocuments(await read(text('Services keep records.')), await read(text('Services must keep records.')))
    expect(changes.map((c) => c.clause)).toEqual(['3.1'])
  })

  it.each([['Article 5 Safety by design', 'Article 5'], ['SECTION 4 ACCOUNTS', 'SECTION 4'], ['Annex B', 'Annex B'], ['Article 7. Every service has a help page.', 'Article 7']])(
    'takes "%s" for a heading',
    async (line, clause) => {
      const text = (rule: string) => ['1.1 This code starts today.', '', line, '', rule]
      const { changes } = await compareDocuments(await read(text('Services keep records.')), await read(text('Services must keep records.')))
      expect(changes.map((c) => c.clause)).toEqual([clause])
    },
  )

  it('names the letter of a list entry under its clause', async () => {
    const list = (b: string) => ['3.1 Services must:', '', '(a) keep records;', '', `(b) ${b}`]
    const { changes } = await compareDocuments(await read(list('answer reports within five days.')), await read(list('answer reports within two days.')))
    expect(changes.map((c) => c.clause)).toEqual(['3.1 (b)'])
  })

  it('reports changes in reading order, each with its own id', async () => {
    const after = swap(BASE[2], '1.1 This code applies to every online service likely used by children.').concat('', '2.3 A new duty is added here for all services.')
    const { changes } = await compareDocuments(await read(BASE), await read(after))
    expect(changes.map((c) => [c.id, c.type])).toEqual([[1, 'modified'], [2, 'added']])
  })

  it('gives matching places in both documents, so two views can scroll together', async () => {
    const { anchors } = await compareDocuments(await read(BASE), await read(['New first page about nothing else.'], BASE))
    expect(anchors.length).toBeGreaterThan(0)
    for (const a of anchors) expect(a.after - a.before).toBeCloseTo(1, 1)
  })

  it('compares two long, completely different documents within a few seconds', async () => {
    const long = (word: string) => Array.from({ length: 60 }, (_, p) => Array.from({ length: 48 }, (_, i) => `${word}${p} rule ${word}${i} says ${word}${p * i} is required here today.`))
    const [a, b] = [await read(...long('a')), await read(...long('b'))]
    const started = Date.now()
    expect((await compareDocuments(a, b)).changes.length).toBeGreaterThan(0)
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('still finds the sentences that stayed when most of a long document was rewritten', async () => {
    const rule = (n: number, word: string) => [`${Math.ceil(n / 20)}.${((n - 1) % 20) + 1} Rule ${n} about ${word}${n} asks every service for ${word}${n * 7} and ${word}${n * 13} each year.`, '']
    const kept = (n: number) => n % 10 === 0
    const book = (word: string) => Array.from({ length: 150 }, (_, p) => Array.from({ length: 20 }, (_, i) => rule(p * 20 + i + 1, kept(p * 20 + i) ? 'same' : word)).flat())
    const [a, b] = [await read(...book('old')), await read(...book('new'))]
    const { counts, anchors } = await compareDocuments(a, b)
    expect(counts.moved).toBe(0)
    expect(counts.modified + counts.removed).toBe(2700)
    expect(anchors.length).toBeGreaterThan(100)
  }, 60_000)

  it('gives the server room for other work during a long comparison', async () => {
    const long = (word: string) => Array.from({ length: 60 }, (_, p) => Array.from({ length: 48 }, (_, i) => `${word}${p} rule ${word}${i} says ${word}${p * i} is required here today.`))
    const [a, b] = [await read(...long('a')), await read(...long('b'))]
    let turns = 0
    const timer = setInterval(() => { turns += 1 }, 1)
    await compareDocuments(a, b)
    clearInterval(timer)
    expect(turns).toBeGreaterThan(1)
  })
})
