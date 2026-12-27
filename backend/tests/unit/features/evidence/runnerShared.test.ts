import { describe, expect, it, vi } from 'vitest'
import { GroqLimitError } from '../../../../src/lib/groq.js'
import { createMeter, isGroqLimit, reliably, RunFailure, RunGoneError, safeMessage } from '../../../../src/features/evidence/runnerShared.js'

const KEY = 'gsk_live_abc123'

describe('safeMessage', () => {
  it('reads the message of the plain objects the database service throws', () => {
    expect(safeMessage({ message: 'relation does not exist', code: '42P01' }, KEY)).toBe('relation does not exist')
    expect(safeMessage({ code: '42P01' }, KEY)).not.toBe('[object Object]')
  })

  it('takes the key, a key-shaped token and a bearer token out of anything it shows', () => {
    const text = safeMessage(new Error(`Authorization: Bearer ${KEY} failed for key ${KEY} and gsk_other_9Z`), KEY)
    expect(text).not.toContain(KEY)
    expect(text).not.toContain('gsk_other_9Z')
    expect(text).not.toMatch(/Bearer\s+gsk/)
    const fromObject = safeMessage({ message: `bad key ${KEY}` }, KEY)
    expect(fromObject).not.toContain(KEY)
  })

  it('never shows a stack', () => {
    expect(safeMessage(new Error('boom'), KEY)).toBe('boom')
  })
})

describe('createMeter', () => {
  it('counts from zero, or goes on from what an earlier turn of the run has used', () => {
    const fresh = createMeter()
    fresh.add(5)
    expect(fresh.used()).toBe(5)
    const goingOn = createMeter(1_200)
    expect(goingOn.used()).toBe(1_200)
    goingOn.add(5)
    expect(goingOn.used()).toBe(1_205)
  })
})

describe('reliably', () => {
  const failing = (times: number, err: Error = new Error('fetch failed')) => {
    let tries = 0
    return vi.fn(async () => {
      tries += 1
      if (tries <= times) throw err
      return `answered at try ${tries}`
    })
  }

  it('tries again after each of the waits', async () => {
    const work = failing(2)
    await expect(reliably({ retryDelaysMs: [0, 0] }, work)).resolves.toBe('answered at try 3')
  })

  it('gives up after the last of them, with the last error', async () => {
    const work = failing(9)
    await expect(reliably({ retryDelaysMs: [0, 0] }, work)).rejects.toThrow('fetch failed')
    expect(work).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['gone', new RunGoneError()],
    ['over', new RunFailure('The app address was removed.')],
  ])('tries nothing again once the run is %s', async (_what, err) => {
    const work = failing(9, err)
    await expect(reliably({ retryDelaysMs: [0, 0] }, work)).rejects.toBe(err)
    expect(work).toHaveBeenCalledTimes(1)
  })
})

describe('isGroqLimit', () => {
  it('knows the limit error and the final 429 that came out as a plain error', () => {
    expect(isGroqLimit(new GroqLimitError(7200))).toBe(true)
    expect(isGroqLimit(new Error('Groq request failed with status 429'))).toBe(true)
    expect(isGroqLimit(new Error('Groq request failed with status 500'))).toBe(false)
  })
})
