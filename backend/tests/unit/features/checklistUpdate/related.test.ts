import { describe, expect, it } from 'vitest'
import { createTextIndex } from '../../../../src/features/checklistUpdate/places.js'
import { relatedPassages } from '../../../../src/features/checklistUpdate/related.js'
import { documentOf } from '../../../helpers/updateDocs.js'

const FILLER = Array.from({ length: 30 }, (_, i) => `${i + 10}.1 Services must keep the privacy records of department ${i} in good order.`)
const OVERVIEW = 'Privacy Policy Overview: at the start of the policy, include a table of contents with headings that shows the passages.'

describe('relatedPassages', () => {
  it('finds the passage a question is about, wherever it stands', async () => {
    const index = createTextIndex(await documentOf(FILLER.slice(0, 15), [...FILLER.slice(15), OVERVIEW]))
    expect(relatedPassages(index, 'Does the privacy notice have a top-level overview with navigable headings?')[0]).toContain('table of contents')
  })

  it('gives a passage once when the document repeats it', async () => {
    const index = createTextIndex(await documentOf([OVERVIEW, ...FILLER.slice(0, 3)], [OVERVIEW]))
    expect(relatedPassages(index, 'overview with headings').filter((p) => p.includes('table of contents'))).toHaveLength(1)
  })

  it('gives at most three, and none when no word fits', async () => {
    const index = createTextIndex(await documentOf(FILLER.slice(0, 15)))
    expect(relatedPassages(index, 'privacy records department').length).toBeLessThanOrEqual(3)
    expect(relatedPassages(index, 'gambling adverts')).toEqual([])
    expect(relatedPassages(createTextIndex({ pageCount: 0, lines: [] }), 'gambling')).toEqual([])
  })
})
