import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createScheduler } from '../../../../src/features/guidelineTracking/scheduler.js'

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'info').mockImplementation(() => {}) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('createScheduler', () => {
  it('looks for due checks again and again until it is stopped', async () => {
    const runDue = vi.fn(async () => 1)
    const scheduler = createScheduler({ runDue }, 1000)
    scheduler.start()
    scheduler.start()
    await vi.advanceTimersByTimeAsync(3000)
    expect(runDue).toHaveBeenCalledTimes(3)
    scheduler.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(runDue).toHaveBeenCalledTimes(3)
  })

  it('goes on after a failed round, and does not overlap a slow one', async () => {
    let finish = () => {}
    const runDue = vi.fn<() => Promise<number>>()
      .mockRejectedValueOnce(new Error('database down'))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(0) }))
      .mockResolvedValue(0)
    const scheduler = createScheduler({ runDue }, 1000)
    scheduler.start()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(runDue).toHaveBeenCalledTimes(2)
    finish()
    await vi.advanceTimersByTimeAsync(1000)
    expect(runDue).toHaveBeenCalledTimes(3)
    scheduler.stop()
  })
})
