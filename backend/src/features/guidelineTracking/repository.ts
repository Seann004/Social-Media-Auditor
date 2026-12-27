import type { FoundPdfRepository } from './foundPdfRepository.js'
import type { ChangeType } from './types.js'

export type TrackingMode = 'file' | 'link' | 'page'
export type Frequency = 'daily' | 'weekly' | 'monthly' | 'manual'
export type CheckStatus = 'first_version' | 'new_version' | 'unchanged' | 'failed'
export type ChangeCounts = Record<ChangeType, number>

/** What an older server kept about a found PDF. Read once, so that it is not lost: see foundPdfs.ts. */
export interface PossibleVersion {
  url: string
  label: string
  /** How much of the saved version's text it keeps, from 0 to 1. */
  share: number
  foundAt: string
}

export interface GuidelineSource {
  guidelineId: string
  url: string
  mode: TrackingMode
  documentUrl: string | null
  documentLabel: string | null
  knownUrls: readonly string[]
  frequency: Frequency
  nextCheckAt: string | null
  lastCheckedAt: string | null
  lastStatus: CheckStatus | null
  lastDetail: string | null
  /** Only an older server writes it. */
  possible: PossibleVersion | null
  createdBy: string | null
}

export interface GuidelineVersion {
  id: string
  guidelineId: string
  versionNo: number
  label: string | null
  /** archive: a copy from the Internet Archive, because the website refused the visit. */
  origin: 'website' | 'upload' | 'archive'
  sourceUrl: string | null
  /** When the Internet Archive made the copy. */
  archivedAt: string | null
  fileName: string
  storagePath: string
  textHash: string
  pageCount: number
  fileSize: number
  /** Since the version before. Null on the first. */
  changeCounts: ChangeCounts | null
  /** Null on a version found on the website that no admin has looked at yet. */
  reviewedAt: string | null
  /** Null while what follows a new version is still to be done: see followUp.ts. */
  followedUpAt: string | null
  createdBy: string | null
  createdAt: string
}

export interface GuidelineCheck {
  id: string
  guidelineId: string
  trigger: 'manual' | 'schedule'
  status: CheckStatus
  detail: string | null
  versionId: string | null
  checkedAt: string
}

export interface GuidelineInfo {
  guidelineId: string
  guidelineName: string
}

export type VersionPatch = Partial<Pick<GuidelineVersion, 'versionNo' | 'label' | 'reviewedAt' | 'changeCounts' | 'followedUpAt'>>
export type SourcePatch = Partial<Omit<GuidelineSource, 'guidelineId'>>

export interface TrackingRepository extends FoundPdfRepository {
  /** A library guideline. Null for an unknown id, and for a project's own copy, which is never tracked. */
  getGuideline(guidelineId: string): Promise<GuidelineInfo | null>

  /** Every library guideline. */
  listGuidelines(): Promise<GuidelineInfo[]>

  getSource(guidelineId: string): Promise<GuidelineSource | null>
  listSources(): Promise<GuidelineSource[]>
  saveSource(source: GuidelineSource): Promise<void>
  patchSource(guidelineId: string, patch: SourcePatch): Promise<void>
  deleteSource(guidelineId: string): Promise<void>
  /** Sources whose next check is due. */
  listDue(now: string): Promise<GuidelineSource[]>
  /** Holds a due check until the given time, unless another server already did. True when this server has the check. */
  claim(source: GuidelineSource, until: string): Promise<boolean>

  /** Newest first. */
  listVersions(guidelineId: string): Promise<GuidelineVersion[]>
  /** Every guideline's versions, for the library's badges. */
  listAllVersions(): Promise<GuidelineVersion[]>
  /** Versions whose follow-up was cut off: created before the given time and never finished. */
  listToFollowUp(createdBefore: string): Promise<GuidelineVersion[]>
  insertVersion(version: GuidelineVersion): Promise<void>
  patchVersion(versionId: string, patch: VersionPatch): Promise<void>
  deleteVersion(versionId: string): Promise<void>

  addCheck(check: GuidelineCheck): Promise<void>
  /** Newest first. */
  listChecks(guidelineId: string, limit: number): Promise<GuidelineCheck[]>
}

export interface DocumentStore {
  save(path: string, bytes: Buffer): Promise<void>
  read(path: string): Promise<Buffer>
  remove(paths: readonly string[]): Promise<void>
  /** Removes every file of a guideline, also when its versions are no longer in the database. */
  removeAllOf(guidelineId: string): Promise<void>
}
