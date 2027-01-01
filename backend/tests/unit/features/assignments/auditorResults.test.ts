import { describe, expect, it } from 'vitest'
import { auditorSummaries, type ResultRow } from '../../../../src/features/assignments/auditorResults.js'
import type { StoredWork } from '../../../../src/features/assignments/repository.js'

const ITEMS = ['q1', 'q2', 'q3', 'q4'].map((itemId) => ({ itemId, guidelineId: 'g', category: 'c', on: true }))
const row = (itemId: string, userId: string, result: string): ResultRow => ({ itemId, userId, result, filledByAi: false })
/** Ali and Bea both do every item, and answer them alike except q4. */
const ROWS = [
  ...['q1', 'q2', 'q3'].flatMap((q) => [row(q, 'ali', 'compliant'), row(q, 'bea', 'compliant')]),
  row('q4', 'ali', 'non_compliant'), row('q4', 'bea', 'compliant'),
]
const split = (submittedBy: string[], submissionStatus = 'not_submitted'): StoredWork => ({
  projectId: 'p', headAuditorId: 'h', submissionStatus, submittedAt: {}, divided: true, revision: 1, submittedBy,
  assignments: ITEMS.flatMap((i) => [{ itemId: i.itemId, userId: 'ali' }, { itemId: i.itemId, userId: 'bea' }]),
})
const summaries = (work: StoredWork | null, submissionStatus = work?.submissionStatus ?? 'not_submitted') =>
  Object.fromEntries(auditorSummaries({ work, submissionStatus, items: ITEMS, rows: ROWS, members: ['ali', 'bea'], nameOf: (id) => id }).map((s) => [s.userId, s]))

describe('what each auditor did, counting only submitted answers', () => {
  it('gives an auditor who has not submitted their live counts, but no score or agreement', () => {
    const { ali } = summaries(split([]))
    expect(ali).toMatchObject({ status: 'in_progress', done: 4, compliant: 3, nonCompliant: 1, score: null, kappa: null, sharedItems: 0 })
  })

  it('works out a submitted auditor’s agreement only against others who submitted', () => {
    const { ali, bea } = summaries(split(['ali']))
    expect(ali.status).toBe('submitted')
    expect(ali.score).not.toBeNull()
    expect(ali).toMatchObject({ kappa: null, sharedItems: 0 })
    expect(bea).toMatchObject({ status: 'in_progress', score: null, kappa: null })
  })

  it('gives everyone their score and agreement once all have submitted', () => {
    const { ali, bea } = summaries(split(['ali', 'bea']))
    expect(ali.score).not.toBeNull()
    expect(ali.kappa).not.toBeNull()
    expect(ali.sharedItems).toBe(4)
    expect(bea.kappa).toBe(ali.kappa)
  })

  it('counts everyone as submitted in an audit where everyone answers everything, once it is in review', () => {
    const { ali } = summaries(null, 'pending_review')
    expect(ali).toMatchObject({ status: 'submitted', sharedItems: 4 })
    expect(ali.kappa).not.toBeNull()
  })

  it('gives no score or agreement in such an audit before it is in review', () => {
    expect(summaries(null, 'not_submitted').ali).toMatchObject({ status: 'in_progress', done: 4, score: null, kappa: null })
  })
})
