import { describe, expect, it } from 'vitest'
import { compareDocuments } from '../../../../src/features/guidelineTracking/compare.js'
import { readPdf } from '../../../../src/features/guidelineTracking/pdfText.js'
import type { Comparison, PdfText } from '../../../../src/features/guidelineTracking/types.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

// The rows that show two versions side by side, and the marks for words that only one of them has, from real PDFs.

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
const ADDED = '1.3 Services must publish how they keep children safe online.'
const withAdded = [...BASE.slice(0, 5), '', ADDED, ...BASE.slice(5)]
const swap = (from: string, to: string) => BASE.map((l) => (l === from ? to : l))

function lineOf(doc: PdfText, start: string) {
  const line = doc.lines.find((l) => l.words.map((w) => w.text).join(' ').startsWith(start))
  if (!line) throw new Error(`No line starts with "${start}"`)
  return line
}
const topOf = (doc: PdfText, start: string) => lineOf(doc, start).page - 1 + lineOf(doc, start).top
const bottomOf = (doc: PdfText, start: string) => lineOf(doc, start).page - 1 + lineOf(doc, start).bottom
const boxOf = (doc: PdfText, start: string, word: string) => lineOf(doc, start).words.find((w) => w.text === word)!.rects[0]
const rowOf = ({ rows }: Comparison, changeId: number) => rows.find((r) => r.changeId === changeId)!

describe('rows', () => {
  it('gives an added paragraph a row of its own, empty in the old document, between the paragraphs around it', async () => {
    const [old, now] = [await read(BASE), await read(withAdded)]
    const result = await compareDocuments(old, now)
    const i = result.rows.findIndex((r) => r.changeId === result.changes[0].id)
    const [row, next] = [result.rows[i], result.rows[i + 1]]
    expect(row.before.from).toBe(row.before.to)
    expect(row.before.from).toBeGreaterThan(bottomOf(old, '1.2'))
    expect(row.before.from).toBeLessThan(topOf(old, '2. Privacy'))
    expect(row.after.from).toBeLessThan(topOf(now, '1.3'))
    expect(row.after.to).toBeGreaterThan(bottomOf(now, '1.3'))
    // The paragraph after it starts a row in both documents, and the same text takes the same room.
    expect(next.before.from).toBeLessThan(topOf(old, '2. Privacy'))
    expect(next.after.from).toBeLessThan(topOf(now, '2. Privacy'))
    expect(next.before.to - next.before.from).toBeCloseTo(next.after.to - next.after.from, 3)
  })

  it('gives a reworded sentence a row of its own, with its text on both sides', async () => {
    const reworded = '1.2 Services must verify the age of each user before sign-up.'
    const [old, now] = [await read(BASE), await read(swap(BASE[4], reworded))]
    const result = await compareDocuments(old, now)
    const row = rowOf(result, result.changes[0].id)
    for (const [doc, span] of [[old, row.before], [now, row.after]] as const) {
      expect(span.from).toBeLessThan(topOf(doc, '1.2'))
      expect(span.to).toBeGreaterThan(bottomOf(doc, '1.2'))
      expect(span.to).toBeLessThan(topOf(doc, '2. Privacy'))
    }
  })

  it('gives a removed paragraph a row of its own, empty in the new document', async () => {
    const [old, now] = [await read(BASE), await read(BASE.filter((l) => !l.startsWith('2.1')))]
    const result = await compareDocuments(old, now)
    const row = rowOf(result, result.changes[0].id)
    expect(row.after.from).toBe(row.after.to)
    expect(row.before.from).toBeLessThan(topOf(old, '2.1'))
    expect(row.before.to).toBeGreaterThan(bottomOf(old, '2.1'))
  })

  it('starts a row just above each paragraph that both documents share, after one for the top of the first page', async () => {
    const doc = await read(BASE)
    const { rows } = await compareDocuments(doc, await read(BASE))
    expect(rows).toHaveLength(7)
    expect(rows.every((r) => r.changeId === null && r.before.from === r.after.from && r.before.to === r.after.to)).toBe(true)
    expect(rows[1].before.from).toBeCloseTo(topOf(doc, '1. Scope') - 0.003, 3)
  })

  it('starts a row just above a paragraph that opens a page, so that the rest of the page before stays with the row above', async () => {
    const [old, now] = [await read(BASE.slice(0, 5), BASE.slice(6)), await read(withAdded.slice(0, 7), BASE.slice(6))]
    const { rows } = await compareDocuments(old, now)
    const row = rows.find((r) => r.before.from > 1)!
    expect(row.before.from).toBeCloseTo(topOf(old, '2. Privacy') - 0.003, 3)
    expect(row.after.from).toBeCloseTo(topOf(now, '2. Privacy') - 0.003, 3)
  })

  it('starts a row just above the same sentence in both documents where a page break falls between sentences both share', async () => {
    const rules = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `Rule ${from + i} of this part stays the same in both editions.`)
    const [old, now] = [await read(rules(1, 3), rules(4, 5)), await read(rules(1, 5))]
    const { rows } = await compareDocuments(old, now)
    const row = rows.find((r) => r.before.from > 1)!
    expect(row.before.from).toBeCloseTo(topOf(old, 'Rule 4 ') - 0.003, 3)
    expect(row.after.from).toBeGreaterThan(bottomOf(now, 'Rule 3 '))
    expect(row.after.from).toBeLessThan(topOf(now, 'Rule 4 '))
  })

  it('starts a row where a page break falls inside a shared sentence, just above the line that holds the same word in the other document', async () => {
    const old = await read(['1.1 The service must keep a record of every message,', 'every photo and every'], ['report it receives and act on it quickly.'])
    const now = await read(['1.1 The service must keep a record of every message,', 'every photo and every report it receives and', 'act on it quickly.'])
    const { changes, rows } = await compareDocuments(old, now)
    expect(changes).toEqual([])
    const row = rows.find((r) => r.before.from > 1)!
    expect(row.before.from).toBeCloseTo(topOf(old, 'report') - 0.003, 3)
    expect(row.after.from).toBeGreaterThan(bottomOf(now, '1.1'))
    expect(row.after.from).toBeLessThan(topOf(now, 'every photo'))
  })

  it('starts a row just above the shared text after a change, though only one document starts a paragraph there', async () => {
    const old = await read(['1.1 Accounts are private.', '', '1.2 Services check the age of each user.'])
    const now = await read(['1.1 Accounts are private by default. 1.2 Services check the age of each user.'])
    const { changes, rows } = await compareDocuments(old, now)
    expect(changes.map((c) => c.type)).toEqual(['modified'])
    const at = rows.findIndex((r) => r.changeId === changes[0].id)
    const next = rows.slice(at + 1).find((r) => r.before.to > r.before.from && r.before.from >= topOf(old, '1.2') - 0.004)!
    expect(next.before.from).toBeCloseTo(topOf(old, '1.2') - 0.003, 3)
  })

  it('gives a changed footnote and text that moved no row of their own', async () => {
    const withNote = (text: string) => buildPdf([[...textPage(BASE), { text, top: 700, size: 8 }]])
    const note = await compareDocuments(await readPdf(withNote('See section 3 of the Act.')), await readPdf(withNote('See section 9 of the Act.')))
    expect(note.changes[0].clause).toBe('Footnote')
    expect(note.rows.some((r) => r.changeId === note.changes[0].id)).toBe(false)

    const moved = '3.9 Every service must name one person who answers for the safety of children.'
    const result = await compareDocuments(await read([moved, '', ...BASE]), await read([...BASE, '', moved]))
    expect(result.changes.map((c) => c.type)).toEqual(['moved'])
    expect(result.rows.some((r) => r.changeId !== null)).toBe(false)
  })

  it('puts the removed text first and then the added text, each part a row, when two documents have nothing in common', async () => {
    const old = ['1. Alpha rules apply to every service in the first group.', '', '2. Beta rules apply to every service in the second group.']
    const now = ['7. Gamma: platforms must publish reports.', '', '8. Delta: platforms must hire moderators.']
    const { changes, rows } = await compareDocuments(await read(old), await read(now))
    expect(changes.map((c) => c.type)).toEqual(['removed', 'removed', 'added', 'added'])
    const held = rows.filter((r) => r.changeId !== null)
    expect(held.map((r) => r.changeId)).toEqual(changes.map((c) => c.id))
    expect(held.map((r) => [r.before.to > r.before.from, r.after.to > r.after.from])).toEqual([[true, false], [true, false], [false, true], [false, true]])
  })

  it('covers both documents from start to end, in order, never going back', async () => {
    const now = await read(['A new first page about something else entirely.'], swap(BASE[4], '1.2 Services must verify the age of each user before sign-up.'))
    const { rows } = await compareDocuments(await read(BASE), now)
    expect([rows[0].before.from, rows[0].after.from]).toEqual([0, 0])
    expect([rows.at(-1)!.before.to, rows.at(-1)!.after.to]).toEqual([1, 2])
    rows.forEach((row, k) => {
      expect(row.before.to).toBeGreaterThanOrEqual(row.before.from)
      expect(row.after.to).toBeGreaterThanOrEqual(row.after.from)
      if (k > 0) expect([row.before.from, row.after.from]).toEqual([rows[k - 1].before.to, rows[k - 1].after.to])
    })
  })

  it('says where the text of each page starts and ends, in both documents', async () => {
    const [old, now] = [await read(BASE), await read(BASE, BASE)]
    const { textBoxes } = await compareDocuments(old, now)
    expect(textBoxes.before.map((b) => b.page)).toEqual([1])
    expect(textBoxes.after.map((b) => b.page)).toEqual([1, 2])
    expect(textBoxes.after[1].top).toBeCloseTo(lineOf(now, '1. Scope').top, 4)
    expect(textBoxes.after[1].bottom).toBeCloseTo(lineOf(now, '2.2').bottom, 4)
  })
})

describe('marks for words that only one document has', () => {
  const realAge = '1.2 Services should verify the real age of each user before sign-up.'

  it('marks the spot in the old document where words were only added, halfway between the two words around them', async () => {
    const old = await read(BASE)
    const { changes } = await compareDocuments(old, await read(swap(BASE[4], realAge)))
    const [the, age] = [boxOf(old, '1.2', 'the'), boxOf(old, '1.2', 'age')]
    expect(changes[0].carets).toHaveLength(1)
    expect(changes[0].carets[0]).toMatchObject({ side: 'before', page: 1, y: the.y, h: the.h })
    expect(changes[0].carets[0].x).toBeCloseTo((the.x + the.w + age.x) / 2, 3)
  })

  it('puts the mark just after the last word of a line when the added words belong at the line break', async () => {
    const old = await read(['1.1 This code applies to every online', 'service used by children.'])
    const { changes } = await compareDocuments(old, await read(['1.1 This code applies to every online and offline', 'service used by children.']))
    const online = boxOf(old, '1.1', 'online')
    expect(changes[0].carets).toHaveLength(1)
    expect(changes[0].carets[0]).toMatchObject({ side: 'before', y: online.y })
    expect(changes[0].carets[0].x).toBeGreaterThan(online.x + online.w)
    expect(changes[0].carets[0].x).toBeLessThan(online.x + online.w + 0.01)
  })

  it('marks the spot in the new document where words were only removed', async () => {
    const now = await read(BASE)
    const { changes } = await compareDocuments(await read(swap(BASE[4], realAge)), now)
    const [the, age] = [boxOf(now, '1.2', 'the'), boxOf(now, '1.2', 'age')]
    expect(changes[0].carets).toHaveLength(1)
    expect(changes[0].carets[0]).toMatchObject({ side: 'after', y: the.y })
    expect(changes[0].carets[0].x).toBeCloseTo((the.x + the.w + age.x) / 2, 3)
  })

  it('marks nothing for a word replaced by another', async () => {
    const { changes } = await compareDocuments(await read(BASE), await read(swap(BASE[4], '1.2 Services must verify the age of each user before sign-up.')))
    expect(changes[0].carets).toEqual([])
  })

  it('marks an added paragraph once in the old document, just after the sentence before it', async () => {
    const old = await read(BASE)
    const { changes } = await compareDocuments(old, await read(withAdded))
    const end = boxOf(old, '1.2', 'sign-up.')
    expect(changes[0].carets).toHaveLength(1)
    expect(changes[0].carets[0]).toMatchObject({ side: 'before', page: 1, y: end.y })
    expect(changes[0].carets[0].x).toBeGreaterThan(end.x + end.w)
  })

  it('marks a removed paragraph once in the new document, just after the sentence before it', async () => {
    const now = await read(BASE.filter((l) => !l.startsWith('2.1')))
    const { changes } = await compareDocuments(await read(BASE), now)
    const heading = boxOf(now, '2. Privacy', 'Privacy')
    expect(changes[0].carets).toEqual([expect.objectContaining({ side: 'after', y: heading.y })])
    expect(changes[0].carets[0].x).toBeGreaterThan(heading.x + heading.w)
  })

  it('marks added text at the very start just before the first word of the old document', async () => {
    const old = await read(BASE)
    const { changes } = await compareDocuments(old, await read(['Foreword: this edition replaces the earlier code entirely.', '', ...BASE]))
    const first = boxOf(old, '1. Scope', '1.')
    expect(changes[0].carets).toEqual([expect.objectContaining({ side: 'before', y: first.y })])
    expect(changes[0].carets[0].x).toBeLessThan(first.x)
  })

  it('marks nothing for text that moved', async () => {
    const moved = '3.9 Every service must name one person who answers for the safety of children.'
    const { changes } = await compareDocuments(await read([moved, '', ...BASE]), await read([...BASE, '', moved]))
    expect(changes[0].carets).toEqual([])
  })
})
