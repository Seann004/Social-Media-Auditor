import type { HeadWork, WorkItem } from '../../../../src/features/assignments/types'

export const ALI = 'ali'
export const MEI = 'mei'

const item = (itemId: string, category: string, over: Partial<WorkItem> = {}): WorkItem => ({
  itemId, guidelineId: 'g1', category, on: true, code: itemId.toUpperCase(), reference: null, text: `Text of ${itemId}`, ...over,
})

/** Two guidelines. Privacy: a1, a2 for Ali, a3 off. Safety: b1 for both, b2 for Ali. Age: c1 for nobody. */
export const headWork = (over: Partial<HeadWork> = {}): HeadWork => ({
  available: true,
  divided: true,
  revision: 4,
  items: [
    item('a1', 'Privacy'), item('a2', 'Privacy'), item('a3', 'Privacy', { on: false }),
    item('b1', 'Safety > Reporting'), item('b2', 'Safety > Reporting'),
    item('c1', 'Age', { guidelineId: 'g2' }),
  ],
  assignments: [
    { itemId: 'a1', userId: ALI }, { itemId: 'a2', userId: ALI },
    { itemId: 'b1', userId: ALI }, { itemId: 'b2', userId: ALI }, { itemId: 'b1', userId: MEI },
  ],
  submittedBy: [],
  submissionStatus: 'not_submitted',
  ...over,
})

export const NO_EFFECTS = { stopCounting: [], countAgain: [], reopen: [], lookAgain: [], unassigned: [] }
