import { describe, expect, it } from 'vitest'
import { estimateRunProgress } from '../../../../src/features/generator/runProgress'
import type { RunProgress, RunStep } from '../../../../src/features/generator/wholeDocumentApi'

/** The progress bar's numbers and words, worked out from the server's step, the time and the document's length. */
const START = Date.parse('2027-01-01T10:00:00.000Z')
const LONG = 200_000 // expected 150 s + 200 s = 350 s
const SHORT = 40_000

const at = (step: RunStep, over: Partial<RunProgress> = {}, stepStartedMs = START): RunProgress => ({
  step,
  stepStartedAt: new Date(stepStartedMs).toISOString(),
  partsDone: 0,
  partsTotal: 4,
  inParts: true,
  ...over,
})

/** The estimate at the moment the step started, so no creep within the step. */
const fresh = (progress: RunProgress | undefined, chars = LONG, elapsedMs = 0) =>
  estimateRunProgress({ progress, elapsedMs, chars, nowMs: progress ? Date.parse(progress.stepStartedAt) : START })

describe('the bar percentage', () => {
  it('is 0% before any report', () => {
    expect(fresh(undefined).percent).toBe(0)
  })

  it('starts finding sections at 0% and creeps no further than 90% of its 3% share', () => {
    expect(fresh(at('sections')).percent).toBe(0)
    const later = estimateRunProgress({ progress: at('sections'), elapsedMs: 600_000, chars: LONG, nowMs: START + 600_000 })
    expect(later.percent).toBeCloseTo(2.7, 5)
  })

  it('counts finished parts within reading: 2 of 4 is 3% + 22.5%', () => {
    expect(fresh(at('reading', { partsDone: 2 })).percent).toBeCloseTo(25.5, 5)
  })

  it('starts merging at 48%, writing at 52% and reviewing at 82%', () => {
    const done = { partsDone: 4 }
    expect(fresh(at('merging', done)).percent).toBeCloseTo(48, 5)
    expect(fresh(at('writing', done)).percent).toBeCloseTo(52, 5)
    expect(fresh(at('reviewing', done)).percent).toBeCloseTo(82, 5)
  })

  it('shares 100% between reading, writing and reviewing for a short document', () => {
    const short = { partsTotal: 1, inParts: false }
    expect(fresh(at('reading', short), SHORT).percent).toBe(0)
    expect(fresh(at('writing', { ...short, partsDone: 1 }), SHORT).percent).toBeCloseTo((0.45 / 0.93) * 100, 5)
    expect(fresh(at('reviewing', { ...short, partsDone: 1 }), SHORT).percent).toBeCloseTo((0.75 / 0.93) * 100, 5)
  })

  it('creeps within a step with time, but stops at 90% of the step', () => {
    // writing is 30% of an expected 350 s = 105 s
    const step = at('writing', { partsDone: 4 })
    const half = estimateRunProgress({ progress: step, elapsedMs: 0, chars: LONG, nowMs: START + 52_500 })
    expect(half.percent).toBeCloseTo(52 + 15, 5)
    const long = estimateRunProgress({ progress: step, elapsedMs: 0, chars: LONG, nowMs: START + 1_000_000 })
    expect(long.percent).toBeCloseTo(52 + 27, 5)
  })

  it('creeps within reading only up to 90% of the next part', () => {
    const step = at('reading', { partsDone: 1 })
    const long = estimateRunProgress({ progress: step, elapsedMs: 0, chars: LONG, nowMs: START + 1_000_000 })
    expect(long.percent).toBeCloseTo(3 + 45 * (1.9 / 4), 5)
  })

  it('never goes above 95%, even after a long time reviewing', () => {
    const late = estimateRunProgress({ progress: at('reviewing', { partsDone: 4 }), elapsedMs: 0, chars: LONG, nowMs: START + 10_000_000 })
    expect(late.percent).toBe(95)
  })
})

describe('the time left', () => {
  it("comes from the document's length while under 10%: 350 s expected, 60 s gone, about 5 min left", () => {
    expect(fresh(at('sections'), LONG, 60_000).timeLeft).toBe('about 5 min left')
  })

  it("comes from this run's pace above 10%: 50% after 3 minutes is about 3 min left", () => {
    // merging is 4% of an expected 350 s = 14 s; 7 s in is half of it, so 48% + 2% = 50%
    const r = estimateRunProgress({ progress: at('merging', { partsDone: 4 }), elapsedMs: 180_000, chars: LONG, nowMs: START + 7_000 })
    expect(r.percent).toBeCloseTo(50, 5)
    expect(r.timeLeft).toBe('about 3 min left')
  })

  it('says under a minute when less than 60 s is left', () => {
    expect(fresh(at('sections'), LONG, 300_000).timeLeft).toBe('under a minute')
  })

  it('says almost done at 15 s or less, and past the expected time, never zero or less', () => {
    expect(fresh(at('sections'), LONG, 340_000).timeLeft).toBe('almost done')
    expect(fresh(at('sections'), LONG, 900_000).timeLeft).toBe('almost done')
  })
})

describe('the words', () => {
  it('names each step', () => {
    expect(fresh(undefined).label).toBe('Starting…')
    expect(fresh(at('sections')).label).toBe("Finding the guideline's sections")
    expect(fresh(at('reading', { partsDone: 2 })).label).toBe('Reading the guideline: 2 of 4 parts done')
    expect(fresh(at('reading', { partsTotal: 1, inParts: false }), SHORT).label).toBe('Reading the guideline')
    expect(fresh(at('merging', { partsDone: 4 })).label).toBe('Merging repeated requirements')
    expect(fresh(at('writing', { partsDone: 4 })).label).toBe('Writing the checks')
    expect(fresh(at('reviewing', { partsDone: 4 })).label).toBe('Reviewing the checks')
  })

  it('shows five steps for a long document, done before the current one and waiting after it', () => {
    expect(fresh(at('merging', { partsDone: 4 })).steps).toEqual([
      { key: 'sections', label: 'Find sections', state: 'done' },
      { key: 'reading', label: 'Read', state: 'done' },
      { key: 'merging', label: 'Merge repeats', state: 'current' },
      { key: 'writing', label: 'Write checks', state: 'waiting' },
      { key: 'reviewing', label: 'Review', state: 'waiting' },
    ])
  })

  it('shows three steps for a short document', () => {
    expect(fresh(at('writing', { partsTotal: 1, partsDone: 1, inParts: false }), SHORT).steps.map((s) => [s.key, s.state])).toEqual([
      ['reading', 'done'],
      ['writing', 'current'],
      ['reviewing', 'waiting'],
    ])
  })

  it("before any report, picks the step row from the document's length and leaves every step waiting", () => {
    expect(fresh(undefined, LONG).steps.map((s) => s.state)).toEqual(['waiting', 'waiting', 'waiting', 'waiting', 'waiting'])
    expect(fresh(undefined, SHORT).steps.map((s) => s.key)).toEqual(['reading', 'writing', 'reviewing'])
  })
})
