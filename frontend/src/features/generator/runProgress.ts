import type { RunProgress, RunStep } from './wholeDocumentApi'

/**
 * The progress bar's numbers and words for a running Claude extraction. The server reports the real step; the
 * share of each step and the expected length come from real runs (ICO 234k characters took 443 s, EDPB 206k
 * took 285 s, CSEA 126k took 331 s). Within a step the bar creeps with time, so it never sits still for minutes.
 */
const WEIGHTS: Record<RunStep, number> = { sections: 0.03, reading: 0.45, merging: 0.04, writing: 0.3, reviewing: 0.18 }
const LONG_STEPS: readonly RunStep[] = ['sections', 'reading', 'merging', 'writing', 'reviewing']
const SHORT_STEPS: readonly RunStep[] = ['reading', 'writing', 'reviewing']
const STEP_LABELS: Record<RunStep, string> = {
  sections: 'Find sections',
  reading: 'Read',
  merging: 'Merge repeats',
  writing: 'Write checks',
  reviewing: 'Review',
}
/** The server reads a document longer than this in parts (PART_MAX_CHARS on the server). */
const PART_MAX_CHARS = 60_000
const BASE_SECONDS = 150
const SECONDS_PER_1000_CHARS = 1
/** Within a step the bar creeps no further than this share of the step. */
const CREEP_CAP = 0.9
const MAX_PERCENT = 95
/** Below this the time left comes from the document's length; above it, from this run's pace. */
const PACE_FROM = 0.1

export type StepState = 'done' | 'current' | 'waiting'

export interface RunEstimate {
  percent: number
  label: string
  timeLeft: string
  steps: { key: RunStep; label: string; state: StepState }[]
}

export const expectedSeconds = (chars: number): number => BASE_SECONDS + (chars / 1000) * SECONDS_PER_1000_CHARS

function labelOf(progress: RunProgress | undefined): string {
  if (progress === undefined) return 'Starting…'
  switch (progress.step) {
    case 'sections':
      return "Finding the guideline's sections"
    case 'reading':
      return progress.inParts ? `Reading the guideline: ${progress.partsDone} of ${progress.partsTotal} parts done` : 'Reading the guideline'
    case 'merging':
      return 'Merging repeated requirements'
    case 'writing':
      return 'Writing the checks'
    case 'reviewing':
      return 'Reviewing the checks'
  }
}

/** How far through its own step the run is, 0 to 1. */
function withinStep(progress: RunProgress, stepShare: number, chars: number, nowMs: number): number {
  const stepSeconds = Math.max(0, (nowMs - Date.parse(progress.stepStartedAt)) / 1000)
  const creep = Math.min(CREEP_CAP, stepSeconds / (stepShare * expectedSeconds(chars)))
  if (progress.step !== 'reading' || progress.partsTotal <= 0) return creep
  const done = progress.partsDone / progress.partsTotal
  return Math.min(Math.max(done, creep), (progress.partsDone + CREEP_CAP) / progress.partsTotal, 1)
}

function percentOf(progress: RunProgress | undefined, steps: readonly RunStep[], chars: number, nowMs: number): number {
  if (progress === undefined) return 0
  const total = steps.reduce((sum, step) => sum + WEIGHTS[step], 0)
  const index = steps.indexOf(progress.step)
  const before = steps.slice(0, Math.max(0, index)).reduce((sum, step) => sum + WEIGHTS[step], 0)
  const share = WEIGHTS[progress.step] / total
  return Math.min(MAX_PERCENT, ((before / total) + share * withinStep(progress, share, chars, nowMs)) * 100)
}

function timeLeftOf(fraction: number, elapsedMs: number, chars: number): string {
  const elapsed = elapsedMs / 1000
  const left = fraction < PACE_FROM ? expectedSeconds(chars) - elapsed : (elapsed * (1 - fraction)) / fraction
  if (left <= 15) return 'almost done'
  if (left < 60) return 'under a minute'
  return `about ${Math.round(left / 60)} min left`
}

export function estimateRunProgress(input: {
  progress?: RunProgress
  elapsedMs: number
  chars: number
  nowMs: number
}): RunEstimate {
  const { progress, elapsedMs, chars, nowMs } = input
  const inParts = progress === undefined ? chars > PART_MAX_CHARS : progress.inParts
  const keys = inParts ? LONG_STEPS : SHORT_STEPS
  const percent = percentOf(progress, keys, chars, nowMs)
  const current = progress === undefined ? -1 : keys.indexOf(progress.step)
  return {
    percent,
    label: labelOf(progress),
    timeLeft: timeLeftOf(percent / 100, elapsedMs, chars),
    steps: keys.map((key, i) => ({
      key,
      label: STEP_LABELS[key],
      state: current < 0 || i > current ? 'waiting' : i === current ? 'current' : 'done',
    })),
  }
}
