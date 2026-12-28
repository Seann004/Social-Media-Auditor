import { describe, expect, it } from 'vitest'
import { createPassageIndex, findPassage } from '../../../../src/features/guidelineTracking/passages.js'
import type { Sentence } from '../../../../src/features/guidelineTracking/sentences.js'

const sentence = (text: string): Sentence => {
  const words = text.split(' ').map((t) => ({ text: t, key: t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), rects: [] }))
  return { words, key: words.map((w) => w.key).join(' '), clause: null, isFirst: true }
}
const list = (...texts: string[]) => texts.map(sentence)
const all = () => true
const RULE = 'Every service must name one person who answers for the safety of children.'
const REWORDED = 'Every large service must name one person who answers for the safety of all children.'

describe('findPassage', () => {
  it('finds a passage that stands elsewhere word for word', () => {
    const [old, new_] = [list(RULE, 'The end of it.'), list('A new opening line here.', 'Another line of text.', RULE)]
    expect(findPassage(createPassageIndex(old), 0, createPassageIndex(new_), all)).toEqual({ at: 2, share: 1 })
  })

  it('finds a passage that was reworded but kept half of its phrases', () => {
    const found = findPassage(createPassageIndex(list(RULE)), 0, createPassageIndex(list('Something else is written in this place.', REWORDED)), all)
    expect(found?.at).toBe(1)
    expect(found?.share).toBeGreaterThanOrEqual(0.5)
  })

  it('finds nothing when less than half of the phrases were kept', () => {
    const other = 'Every service must name one contact point and publish its address on the start page.'
    expect(findPassage(createPassageIndex(list(RULE)), 0, createPassageIndex(list(other)), all)).toBeNull()
  })

  it('takes the copy with the same text around it when a sentence is repeated', () => {
    const old = list('Rules about adverts for toys.', RULE, 'Rules about games with chat.')
    const new_ = list('Some first words here.', RULE, 'Some words between them.', 'Rules about adverts for toys.', RULE, 'Rules about games with chat.')
    expect(findPassage(createPassageIndex(old), 1, createPassageIndex(new_), all)?.at).toBe(4)
  })

  it('leaves out what is taken already', () => {
    const new_ = createPassageIndex(list(RULE, 'Other words stand here.'))
    expect(findPassage(createPassageIndex(list(RULE)), 0, new_, (at) => at !== 0)).toBeNull()
  })

  it('does not look for a very short sentence', () => {
    expect(findPassage(createPassageIndex(list('See the annex below.')), 0, createPassageIndex(list('See the annex below.')), all)).toBeNull()
  })

  it('finds nothing in an empty document', () => {
    expect(findPassage(createPassageIndex(list(RULE)), 0, createPassageIndex([]), all)).toBeNull()
  })
})
