import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRunQueue } from '../../../../src/features/evidence/queue.js'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

afterEach(() => vi.restoreAllMocks())

describe('createRunQueue', () => {
  it('runs at most one job at a time and starts the next when one finishes', async () => {
    const gates = new Map([['a', deferred()], ['b', deferred()], ['c', deferred()]])
    const started: string[] = []
    let running = 0
    let peak = 0
    const queue = createRunQueue(async (id) => {
      started.push(id)
      running += 1
      peak = Math.max(peak, running)
      await gates.get(id)!.promise
      running -= 1
    })

    queue.enqueue('a')
    queue.enqueue('b')
    queue.enqueue('c')
    await Promise.resolve()
    expect(started).toEqual(['a'])

    gates.get('a')!.resolve()
    await vi.waitFor(() => expect(started).toEqual(['a', 'b']))
    gates.get('b')!.resolve()
    await vi.waitFor(() => expect(started).toEqual(['a', 'b', 'c']))
    gates.get('c')!.resolve()
    await queue.idle()
    expect(peak).toBe(1)
  })

  it('a job that throws does not stop the queue', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const done: string[] = []
    const queue = createRunQueue(async (id) => {
      if (id === 'bad') throw new Error('boom')
      done.push(id)
    })

    queue.enqueue('bad')
    queue.enqueue('good')
    await queue.idle()

    expect(done).toEqual(['good'])
    expect(error).toHaveBeenCalled()
  })

  it('a job that throws without a promise (synchronously) does not stop the queue either', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const done: string[] = []
    const queue = createRunQueue(((id: string) => {
      if (id === 'bad') throw new Error('sync boom')
      done.push(id)
      return Promise.resolve()
    }) as (id: string) => Promise<void>)

    queue.enqueue('bad')
    queue.enqueue('good')
    await queue.idle()
    expect(done).toEqual(['good'])
  })

  it('idle resolves at once when nothing was queued, and runs up to the concurrency given', async () => {
    const queue = createRunQueue(async () => undefined, 2)
    await queue.idle()

    const gates = [deferred(), deferred(), deferred()]
    let next = 0
    let running = 0
    let peak = 0
    const wide = createRunQueue(async () => {
      const gate = gates[next++]
      running += 1
      peak = Math.max(peak, running)
      await gate.promise
      running -= 1
    }, 2)
    wide.enqueue('1')
    wide.enqueue('2')
    wide.enqueue('3')
    await Promise.resolve()
    expect(next).toBe(2)
    gates.forEach((g) => g.resolve())
    await wide.idle()
    expect(peak).toBe(2)
  })

  it('tells which runs it has in hand, running or waiting, and how many wait', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const gate = deferred()
    const queue = createRunQueue(async (id) => {
      await gate.promise
      if (id === 'b') throw new Error('boom')
    })
    expect([queue.known(), queue.waitingCount()]).toEqual([[], 0])
    for (const id of ['a', 'b', 'c']) queue.enqueue(id)
    expect([queue.known(), queue.waitingCount()]).toEqual([['a', 'b', 'c'], 2])
    gate.resolve()
    await queue.idle()
    expect([queue.known(), queue.waitingCount()]).toEqual([[], 0])
  })

  it('names a run once that goes to the back of the queue while it is still running', async () => {
    const gate = deferred()
    let turns = 0
    const queue = createRunQueue(async (id) => {
      turns += 1
      if (turns === 1) queue.enqueue(id)
      await gate.promise
    })
    queue.enqueue('a')
    expect(queue.known()).toEqual(['a'])
    gate.resolve()
    await queue.idle()
    expect(turns).toBe(2)
  })

  it('still has a run in hand whose next job has begun when the one before it ends', async () => {
    const gates = [deferred(), deferred()]
    let turns = 0
    const queue = createRunQueue(() => gates[turns++].promise, 2)
    queue.enqueue('a')
    queue.enqueue('a')
    gates[0].resolve()
    await vi.waitFor(() => expect(turns).toBe(2))
    await new Promise((resolve) => setImmediate(resolve))
    expect(queue.known()).toEqual(['a'])
    gates[1].resolve()
    await queue.idle()
    expect(queue.known()).toEqual([])
  })
})
