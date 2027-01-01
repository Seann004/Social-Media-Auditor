import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFlagAnswered } from '../../../../src/features/sendBack/flagAnswered.js'

const P = 'project-1'
const people = (ids: readonly string[]) => Promise.resolve(ids.map((userId) => ({ userId, userName: userId, userEmail: `${userId}@example.test` })))

function setup(flaggers: string[], notifyFails = false) {
  const notify = vi.fn(async () => { if (notifyFails) throw new Error('mail down') })
  const tell = createFlagAnswered({
    flaggersOf: async () => flaggers,
    titleOf: async () => 'TEST audit',
    people: { listPeople: people },
    notifier: { notify },
    now: () => new Date('2027-01-02T10:00:00.000Z'),
  })
  return { tell, notify }
}

afterEach(() => vi.restoreAllMocks())

describe('telling the auditor whose flag was answered', () => {
  it('tells each auditor who flagged the question, with the final answer and note', async () => {
    const { tell, notify } = setup(['ali'])
    await tell(P, 'q1', 'non_compliant', 'No age gate at all.')
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith([expect.objectContaining({ userId: 'ali' })], expect.objectContaining({
      kind: 'flag_answered',
      body: 'Final answer: No. Note: No age gate at all.',
      eventKey: `flag_answered:${P}:q1:ali:2027-01-02T10:00:00.000Z`,
    }))
  })

  it('tells nobody when nobody flagged the question', async () => {
    const { tell, notify } = setup([])
    await tell(P, 'q1', 'compliant', '')
    expect(notify).not.toHaveBeenCalled()
  })

  it('never throws, and logs a failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { tell } = setup(['ali'], true)
    await expect(tell(P, 'q1', 'compliant', '')).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('[send-back]'), expect.anything())
  })
})
