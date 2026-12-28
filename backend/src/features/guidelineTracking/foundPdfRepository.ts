import type { Likeness } from './sameDocument.js'

/** waiting: an admin decides. seen_before: it was on the page before the app listed what it finds. used: its text is a saved version. */
export type FoundPdfStatus = 'waiting' | 'dismissed' | 'used' | 'seen_before'

/** A PDF that the tracked page links to, besides the one that is followed. */
export interface FoundPdf {
  id: string
  guidelineId: string
  url: string
  label: string
  /** How much of the most alike saved version is in the PDF, from 0 to 1. Null while unread. */
  share: number | null
  /** How much of the PDF is in that version. */
  backShare: number | null
  flag: Likeness | null
  textHash: string | null
  /** The texts of this address that an admin turned down or deleted. None of them is offered again. */
  turnedDown: readonly string[]
  /** Why it could not be read. */
  problem: string | null
  tries: number
  status: FoundPdfStatus
  foundAt: string
  readAt: string | null
  decidedAt: string | null
}

export type FoundPdfPatch = Partial<Omit<FoundPdf, 'id' | 'guidelineId' | 'url'>>

export interface FoundPdfRepository {
  /** In the order they were found. */
  listFound(guidelineId: string): Promise<FoundPdf[]>
  /** Every guideline's waiting PDFs, for the overview. */
  listWaitingFound(): Promise<FoundPdf[]>
  /** An address that is listed already is left as it is. */
  addFound(rows: readonly FoundPdf[]): Promise<void>
  patchFound(id: string, patch: FoundPdfPatch): Promise<void>
  /** Removes a guideline's list: all of it, or only what nobody decided on. */
  removeFound(guidelineId: string, which: 'all' | 'undecided'): Promise<void>
}
