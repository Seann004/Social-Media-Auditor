/**
 * Where a "Full document" run is, reported as it moves on so the page can show a real progress bar. The steps
 * "sections" and "merging" only happen when the document is read in parts.
 */
export type RunStep = 'sections' | 'reading' | 'merging' | 'writing' | 'reviewing'

export interface RunProgress {
  step: RunStep
  /** When this step began, as an ISO time; the same for every report within one step. */
  stepStartedAt: string
  partsDone: number
  partsTotal: number
  /** The document is read in parts, so the run has the sections and merging steps. */
  inParts: boolean
}

export type OnProgress = (progress: RunProgress) => void

export interface PartCounts {
  partsDone: number
  partsTotal: number
  inParts: boolean
}

/** A reporter that stamps each new step with its start time and keeps it while the same step reports again. */
export function progressReporter(onProgress: OnProgress | undefined, now: () => Date = () => new Date()) {
  let current: { step: RunStep; startedAt: string } | null = null
  return (step: RunStep, counts: PartCounts): void => {
    if (onProgress === undefined) return
    if (current === null || current.step !== step) current = { step, startedAt: now().toISOString() }
    onProgress({ step, stepStartedAt: current.startedAt, ...counts })
  }
}
