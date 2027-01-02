import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSendBack } from '../../../../src/features/sendBack/sendBack.js'
import { SendBackError } from '../../../../src/features/sendBack/repository.js'
import { memoryProject, memoryRows, memoryWork, type ProjectState, type WorkSetup } from '../../../helpers/memorySendBack.js'

const P = 'project-1'
const HEAD = 'head'
const ALI = 'ali'
const BEN = 'ben'
const Q1 = 'q1'
const Q2 = 'q2'
const Q3 = 'q3'
const NOW = '2027-01-02T10:00:00.000Z'

const answered = (userId: string, ...itemIds: string[]) => itemIds.map((itemId) => ({ itemId, userId, filledByAi: false }))

interface World { project?: Partial<ProjectState>; work?: Partial<WorkSetup>; tellFails?: boolean; results?: { itemId: string; userId: string; result: string }[] }

function world({ project = {}, work = {}, tellFails = false, results = [] }: World = {}) {
  const rows = memoryRows(results)
  const gate = memoryProject({ title: 'TEST audit', headAuditorId: HEAD, submissionStatus: 'pending_review', ...project })
  const store = memoryWork(P, {
    divided: true,
    assignments: [{ itemId: Q1, userId: ALI }, { itemId: Q2, userId: ALI }, { itemId: Q3, userId: BEN }],
    submittedBy: [ALI, BEN],
    items: [Q1, Q2, Q3],
    answers: [...answered(ALI, Q1, Q2), ...answered(BEN, Q3)],
    submissionStatus: 'pending_review',
    ...work,
  })
  const told: { userId: string; title: string; count: number; sentAt: string }[] = []
  const tell = vi.fn(async (_projectId: string, userId: string, title: string, count: number, sentAt: string) => {
    if (tellFails) throw new Error('mail down')
    told.push({ userId, title, count, sentAt })
  })
  const sendBack = createSendBack({ rows, work: store, project: gate, tell, now: () => new Date(NOW) })
  return { rows, gate, store, told, sendBack }
}

async function refused(run: Promise<unknown>, status: number, message: RegExp): Promise<void> {
  const err = await run.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(SendBackError)
  expect((err as SendBackError).status).toBe(status)
  expect((err as SendBackError).message).toMatch(message)
}

afterEach(() => vi.restoreAllMocks())

describe('the answer a note was sent about', () => {
  it('keeps each auditor’s answer at the moment the question is sent back', async () => {
    const { sendBack, rows } = world({
      work: { assignments: [{ itemId: Q1, userId: ALI }, { itemId: Q1, userId: BEN }] },
      results: [{ itemId: Q1, userId: ALI, result: 'non_compliant' }, { itemId: Q1, userId: BEN, result: 'compliant' }, { itemId: Q2, userId: ALI, result: 'partially' }],
    })
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'Look again' }])
    expect(rows.all.map((r) => [r.userId, r.answerWhenSent]).sort()).toEqual([[ALI, 'non_compliant'], [BEN, 'compliant']])
  })

  it('keeps no answer for an auditor who has none saved on the question', async () => {
    const { sendBack, rows } = world({ results: [] })
    await sendBack.send(P, HEAD, [{ itemId: Q3, note: 'Look again' }])
    expect(rows.all.map((r) => r.answerWhenSent)).toEqual([null])
  })

  it('keeps the answer each time the question is sent again', async () => {
    const results = [{ itemId: Q1, userId: ALI, result: 'non_compliant' }]
    const { sendBack, rows, gate } = world({ results })
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'first' }])
    results[0].result = 'compliant'
    gate.state!.submissionStatus = 'rejected'
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'second' }])
    expect(rows.all.map((r) => [r.note, r.answerWhenSent])).toEqual([['first', 'non_compliant'], ['second', 'compliant']])
  })
})

describe('who a question goes back to', () => {
  it('goes to the auditor it is assigned to in a split audit', async () => {
    const { sendBack, rows } = world()
    const out = await sendBack.send(P, HEAD, [{ itemId: Q3, note: 'Check the age gate again' }])
    expect(out).toEqual({ sentTo: [BEN], count: 1 })
    expect(rows.all.map((r) => [r.itemId, r.userId])).toEqual([[Q3, BEN]])
  })

  it('goes to both auditors of a question they share, when both have submitted', async () => {
    const { sendBack, rows } = world({ work: { assignments: [{ itemId: Q1, userId: ALI }, { itemId: Q1, userId: BEN }] } })
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'Look again' }])
    expect(rows.all.map((r) => r.userId).sort()).toEqual([ALI, BEN])
  })

  it('goes to every auditor who answered it when everyone answers everything', async () => {
    const { sendBack, rows } = world({ work: { divided: false, assignments: [], submittedBy: [], answers: [...answered(ALI, Q1), ...answered(BEN, Q1, Q2)] } })
    const out = await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'Look again' }])
    expect(out.sentTo.sort()).toEqual([ALI, BEN])
    expect(rows.all).toHaveLength(2)
  })

  it('goes to the auditor an answer the AI filled in is stored under', async () => {
    const { sendBack, rows } = world({ work: { divided: false, assignments: [], submittedBy: [], answers: [{ itemId: Q2, userId: BEN, filledByAi: true }] } })
    await sendBack.send(P, HEAD, [{ itemId: Q2, note: 'The AI guessed this' }])
    expect(rows.all.map((r) => r.userId)).toEqual([BEN])
  })
})

describe('what sending back does', () => {
  it('keeps one record per question per auditor, with the note and the sender', async () => {
    const { sendBack, rows } = world()
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: '  First note  ' }, { itemId: Q2, note: 'Second note' }])
    expect(rows.all.map(({ projectId, itemId, userId, sentBy, note, sentAt, answeredAt }) => ({ projectId, itemId, userId, sentBy, note, sentAt, answeredAt }))).toEqual([
      { projectId: P, itemId: Q1, userId: ALI, sentBy: HEAD, note: 'First note', sentAt: NOW, answeredAt: null },
      { projectId: P, itemId: Q2, userId: ALI, sentBy: HEAD, note: 'Second note', sentAt: NOW, answeredAt: null },
    ])
  })

  it('keeps both notes when the same question is sent again before the auditor answers', async () => {
    const { sendBack, rows, gate } = world()
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'Old note' }])
    gate.state!.submissionStatus = 'rejected'
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'New note' }])
    expect(rows.all.filter((r) => r.answeredAt === null).map((r) => r.note)).toEqual(['Old note', 'New note'])
  })

  it('opens only the parts of the auditors it went to', async () => {
    const { sendBack, store } = world()
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'Look again' }])
    expect(store.reopenedParts).toEqual([ALI])
  })

  it('takes an audit out of review, leaving its remarks alone', async () => {
    const { sendBack, gate } = world()
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'Look again' }])
    expect(gate.state!.submissionStatus).toBe('rejected')
    expect(gate.reopened).toBe(1)
  })

  it('tells each auditor once, with their own count', async () => {
    const { sendBack, told } = world()
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'a' }, { itemId: Q2, note: 'b' }, { itemId: Q3, note: 'c' }])
    expect(told).toEqual([
      { userId: ALI, title: 'TEST audit', count: 2, sentAt: NOW },
      { userId: BEN, title: 'TEST audit', count: 1, sentAt: NOW },
    ])
  })

  it('keeps the send-back when the notice fails, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { sendBack, rows } = world({ tellFails: true })
    await expect(sendBack.send(P, HEAD, [{ itemId: Q1, note: 'Look again' }])).resolves.toEqual({ sentTo: [ALI], count: 1 })
    expect(rows.all).toHaveLength(1)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('[send-back]'), expect.anything())
  })
})

describe('what is refused', () => {
  it('refuses an empty list', async () => {
    await refused(world().sendBack.send(P, HEAD, []), 400, /Choose at least one question/)
  })

  it('refuses a blank note', async () => {
    await refused(world().sendBack.send(P, HEAD, [{ itemId: Q1, note: '   ' }]), 400, /Write a note/)
  })

  it('refuses a note over 1,000 characters', async () => {
    await refused(world().sendBack.send(P, HEAD, [{ itemId: Q1, note: 'x'.repeat(1001) }]), 400, /1,000 characters/)
  })

  it('takes a note of exactly 1,000 characters', async () => {
    await expect(world().sendBack.send(P, HEAD, [{ itemId: Q1, note: 'x'.repeat(1000) }])).resolves.toMatchObject({ count: 1 })
  })

  it('refuses the same question twice in one list', async () => {
    await refused(world().sendBack.send(P, HEAD, [{ itemId: Q1, note: 'a' }, { itemId: Q1, note: 'b' }]), 400, /more than once/)
  })

  it('refuses a question that is not in the project', async () => {
    await refused(world().sendBack.send(P, HEAD, [{ itemId: 'elsewhere', note: 'a' }]), 400, /not in this audit/)
  })

  it('refuses anyone but this audit’s head auditor', async () => {
    await refused(world().sendBack.send(P, 'other-head', [{ itemId: Q1, note: 'a' }]), 403, /Only this audit's head auditor/)
  })

  it('refuses a project that is gone', async () => {
    const { sendBack, gate } = world()
    gate.state = null
    await refused(sendBack.send(P, HEAD, [{ itemId: Q1, note: 'a' }]), 404, /not found/)
  })

  it('refuses an approved audit', async () => {
    await refused(world({ project: { submissionStatus: 'approved' } }).sendBack.send(P, HEAD, [{ itemId: Q1, note: 'a' }]), 409, /already approved/)
  })

  it('refuses a question nobody has answered', async () => {
    const { sendBack } = world({ work: { divided: false, assignments: [], submittedBy: [], answers: answered(ALI, Q1) } })
    await refused(sendBack.send(P, HEAD, [{ itemId: Q2, note: 'a' }]), 400, /Nobody has answered/)
  })

})

describe('a note before the auditor submits', () => {
  it('saves and tells an auditor who has not submitted yet, without opening anything', async () => {
    const { sendBack, rows, store, gate, told } = world({ project: { submissionStatus: 'not_submitted' }, work: { submittedBy: [ALI] } })
    await expect(sendBack.send(P, HEAD, [{ itemId: Q3, note: 'Look at the settings page' }])).resolves.toEqual({ sentTo: [BEN], count: 1 })
    expect(rows.all.map((r) => [r.userId, r.note])).toEqual([[BEN, 'Look at the settings page']])
    expect(store.reopenedParts).toEqual([])
    expect(gate.state!.submissionStatus).toBe('not_submitted')
    expect(told.map((t) => t.userId)).toEqual([BEN])
  })

  it('opens only the part of the auditor who submitted, when one has and one is still working', async () => {
    const { sendBack, store, told } = world({ project: { submissionStatus: 'not_submitted' }, work: { submittedBy: [ALI] } })
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'for Ali' }, { itemId: Q3, note: 'for Ben' }])
    expect(store.reopenedParts).toEqual([ALI])
    expect(told.map((t) => t.userId)).toEqual([ALI, BEN])
  })

  it('saves and tells in an audit where everyone answers everything that is not in review, leaving its status alone', async () => {
    const { sendBack, rows, gate } = world({ project: { submissionStatus: 'not_submitted' }, work: { divided: false, assignments: [], submittedBy: [] } })
    await expect(sendBack.send(P, HEAD, [{ itemId: Q1, note: 'a' }])).resolves.toMatchObject({ sentTo: [ALI] })
    expect(rows.all).toHaveLength(1)
    expect(gate.state!.submissionStatus).toBe('not_submitted')
    expect(gate.reopened).toBe(0)
  })
})

describe('reading and closing send-backs', () => {
  it('gives the head auditor every open send-back, and an auditor only their own', async () => {
    const { sendBack } = world()
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'for Ali' }, { itemId: Q3, note: 'for Ben' }])
    expect((await sendBack.listFor(P, { userId: HEAD, isHead: true })).map((r) => r.note)).toEqual(['for Ali', 'for Ben'])
    expect((await sendBack.listFor(P, { userId: BEN, isHead: false })).map((r) => r.note)).toEqual(['for Ben'])
  })

  it('marks only that auditor’s send-backs answered when they submit again, keeping the notes', async () => {
    const { sendBack, rows } = world()
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'for Ali' }, { itemId: Q3, note: 'for Ben' }])
    await sendBack.answered(P, ALI)
    expect(rows.all.map((r) => [r.userId, r.note, r.answeredAt])).toEqual([[ALI, 'for Ali', NOW], [BEN, 'for Ben', null]])
    expect((await sendBack.listFor(P, { userId: HEAD, isHead: true })).map((r) => [r.note, r.answeredAt])).toEqual([['for Ali', NOW], ['for Ben', null]])
  })

  it('marks every open note of that auditor answered, also two on one question', async () => {
    const { sendBack, rows, gate } = world()
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'first' }])
    gate.state!.submissionStatus = 'rejected'
    await sendBack.send(P, HEAD, [{ itemId: Q1, note: 'second' }])
    await sendBack.answered(P, ALI)
    expect(rows.all.map((r) => [r.note, r.answeredAt])).toEqual([['first', NOW], ['second', NOW]])
  })
})
