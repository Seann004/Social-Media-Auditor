import { describe, expect, it } from 'vitest'
import { flagAnsweredNotice, sentBackNotice } from '../../../../src/features/sendBack/notices.js'

const P = 'project-1'

describe('the notice that questions came back', () => {
  it('names one question, the audit, and links to it', () => {
    expect(sentBackNotice({ projectId: P, userId: 'ali', title: 'TEST audit', count: 1, sentAt: '2027-01-02T10:00:00.000Z' })).toEqual({
      guidelineId: null,
      kind: 'questions_sent_back',
      title: 'The head auditor sent back 1 question in TEST audit',
      body: "Open the audit to read the note on each one, change your answer if needed, and submit when you're done.",
      link: `/projects/${P}`,
      eventKey: `questions_sent_back:${P}:ali:2027-01-02T10:00:00.000Z`,
    })
  })

  it('counts more than one question', () => {
    expect(sentBackNotice({ projectId: P, userId: 'ali', title: 'TEST audit', count: 3, sentAt: 't' }).title).toBe('The head auditor sent back 3 questions in TEST audit')
  })
})

describe('the notice that a flagged question was answered', () => {
  it('gives the final answer and the note', () => {
    expect(flagAnsweredNotice({ projectId: P, itemId: 'q1', userId: 'ali', title: 'TEST audit', status: 'partially', note: 'Only the sign-up page checks age.', resolvedAt: 'r1' })).toEqual({
      guidelineId: null,
      kind: 'flag_answered',
      title: 'The head auditor answered a question you flagged in TEST audit',
      body: 'Final answer: Partially. Note: Only the sign-up page checks age.',
      link: `/projects/${P}`,
      eventKey: `flag_answered:${P}:q1:ali:r1`,
    })
  })

  it.each([
    ['compliant', 'Yes'],
    ['non_compliant', 'No'],
    ['not_applicable', 'N/A'],
  ])('names the answer %s as "%s", and leaves out an empty note', (status, label) => {
    expect(flagAnsweredNotice({ projectId: P, itemId: 'q1', userId: 'ali', title: 'T', status, note: '  ', resolvedAt: 'r' }).body).toBe(`Final answer: ${label}.`)
  })
})
