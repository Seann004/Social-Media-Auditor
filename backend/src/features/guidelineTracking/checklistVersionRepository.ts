/** A checklist question with every field a project copies, as kept in a version. */
export interface VersionItem {
  itemId: string
  itemDescription: string
  category: string
  severity: string
  reference: string | null
  itemName: string | null
  helpText: string | null
  answerOptions: string | null
  verbatimClauseText: string | null
  itemCode: string | null
  rowType: string | null
  evidenceSource: string | null
}

/** A frozen copy of a library guideline's checklist, or (major and minor null) the one draft. */
export interface ChecklistVersion {
  id: string
  guidelineId: string
  major: number | null
  minor: number | null
  items: VersionItem[]
  /** The order the library shows the categories in. */
  categories: string[]
  basedOnVersionId: string | null
  /** Kept when the PDF is deleted, which clears basedOnVersionId. */
  basedOnVersionNo: number | null
  basedOnLabel: string | null
  restoredFrom: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

/** Another save took this number a moment earlier. */
export class VersionConflict extends Error {
  constructor() {
    super('This checklist version number is taken.')
    this.name = 'VersionConflict'
  }
}

/** Where checklist versions, the draft and the library's own checklist are read and written. Never a project's copy. */
export interface ChecklistVersionRepository {
  /** Saved versions, newest first. */
  listSaved(guidelineId: string): Promise<ChecklistVersion[]>
  getSaved(guidelineId: string, id: string): Promise<ChecklistVersion | null>
  getDraft(guidelineId: string): Promise<ChecklistVersion | null>
  /** Makes or replaces the guideline's one draft. */
  putDraft(draft: ChecklistVersion): Promise<void>
  deleteDraft(guidelineId: string): Promise<void>
  /** Throws VersionConflict when the number is taken. */
  insertSaved(version: ChecklistVersion): Promise<void>
  /** The library's own checklist. */
  liveItems(guidelineId: string): Promise<VersionItem[]>
  liveCategories(guidelineId: string): Promise<string[]>
  /** Makes the library's own checklist exactly these items, in place by itemId. Safe to repeat. */
  applyLive(guidelineId: string, items: readonly VersionItem[], categories: readonly string[]): Promise<void>
  guidelineVersionText(guidelineId: string): Promise<string | null>
  setGuidelineVersion(guidelineId: string, text: string): Promise<void>
  /** Shown names of the people who saved versions. */
  userNames(userIds: readonly string[]): Promise<Map<string, string>>
}
