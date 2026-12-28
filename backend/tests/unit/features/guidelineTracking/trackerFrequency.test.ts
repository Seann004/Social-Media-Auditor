import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTracker, type Tracker } from '../../../../src/features/guidelineTracking/tracker.js'
import type { Frequency } from '../../../../src/features/guidelineTracking/repository.js'
import type { OpenedUrl } from '../../../../src/features/guidelineTracking/webDocument.js'
import { createMemoryTracking, type MemoryTracking } from '../../../helpers/memoryTracking.js'
import { buildPdf, textPage } from '../../../fixtures/simplePdf.js'

const G = 'g-1'
const FILE = 'https://regulator.test/code.pdf'
const PDF = buildPdf([textPage(['1.1 Services must verify the age of each user.'])])

let memory: MemoryTracking
let now: Date
let tracker: Tracker
let answer: () => OpenedUrl | Promise<OpenedUrl>

beforeEach(() => {
  memory = createMemoryTracking({ [G]: 'Code' })
  now = new Date('2026-12-14T08:00:00.000Z')
  answer = () => ({ kind: 'pdf', url: FILE, bytes: PDF })
  tracker = createTracker({ repo: memory.repo, files: memory.files, web: { open: async () => answer(), printPage: async () => { throw new Error('not used') } }, now: () => now })
})

const track = (frequency: Frequency = 'weekly') => tracker.track(G, { url: FILE, mode: 'file', frequency }, 'admin-1')
const source = async () => (await tracker.state(G)).source

describe('changing how often a website is checked', () => {
  it.each([['daily', '2026-12-15T08:00:00.000Z'], ['weekly', '2026-12-21T08:00:00.000Z'], ['monthly', '2027-01-13T08:00:00.000Z']] as const)(
    '%s: the next check is that long after the last one', async (frequency, nextCheckAt) => {
      await track(frequency === 'weekly' ? 'monthly' : 'weekly')
      now = new Date('2026-12-14T20:00:00.000Z')
      await tracker.setFrequency(G, frequency)
      expect(await source()).toMatchObject({ frequency, nextCheckAt })
    })

  it('checks now when that time has passed', async () => {
    await track('monthly')
    now = new Date('2026-12-20T08:00:00.000Z')
    await tracker.setFrequency(G, 'daily')
    expect((await source())?.nextCheckAt).toBe('2026-12-20T08:00:00.000Z')
    expect(await tracker.runDue()).toBe(1)
  })

  it('plans no check when only an admin checks, and plans one again after that', async () => {
    await track()
    await tracker.setFrequency(G, 'manual')
    expect(await source()).toMatchObject({ frequency: 'manual', nextCheckAt: null })
    await tracker.setFrequency(G, 'weekly')
    expect((await source())?.nextCheckAt).toBe('2026-12-21T08:00:00.000Z')
  })

  it('checks now when the website was never checked', async () => {
    await track('manual')
    await memory.repo.patchSource(G, { lastCheckedAt: null })
    await tracker.setFrequency(G, 'daily')
    expect((await source())?.nextCheckAt).toBe(now.toISOString())
  })

  it('leaves everything else as it was', async () => {
    await track()
    const before = await source()
    await tracker.setFrequency(G, 'daily')
    expect(await source()).toEqual({ ...before, frequency: 'daily', nextCheckAt: '2026-12-15T08:00:00.000Z' })
  })

  it('is refused while a check runs, and that check keeps the old frequency', async () => {
    await track()
    let release = () => {}
    answer = () => new Promise((resolve) => { release = () => resolve({ kind: 'pdf', url: FILE, bytes: PDF }) })
    const running = tracker.check(G, 'manual')
    await vi.waitFor(() => expect(tracker.setFrequency(G, 'daily')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/being checked right now/) }))
    release()
    await running
    expect(await source()).toMatchObject({ frequency: 'weekly' })
  })

  it('needs a tracked guideline of the library', async () => {
    await expect(tracker.setFrequency(G, 'daily')).rejects.toMatchObject({ status: 409, message: 'This guideline is not tracked.' })
    await expect(tracker.setFrequency('nope', 'daily')).rejects.toMatchObject({ status: 404 })
  })
})
