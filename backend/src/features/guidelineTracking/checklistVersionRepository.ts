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

/** The draft is not the one that was read any more: someone else changed it. */
export class DraftConflict extends Error {
  constructor() {
    super('This checklist draft was changed by someone else.')
    this.name = 'DraftConflict'
  }
}

/** The PDF version a checklist is made from. The id is null once that PDF is deleted. */
export interface PdfRef {
  id: string | null
  versionNo: number
  label: string | null
}

/** Where checklist versions, the draft and the library's own checklist are read and written. Never a project's copy. */
export interface ChecklistVersionRepository {
  /** Saved versions, newest first. */
  listSaved(guidelineId: string): Promise<ChecklistVersion[]>
  getSaved(guidelineId: string, id: string): Promise<ChecklistVersion | null>
  getDraft(guidelineId: string): Promise<ChecklistVersion | null>
  /** Makes the guideline's one draft (`expected` null), or replaces the one last changed at `expected`. Throws DraftConflict when it is another by now. */
  putDraft(draft: ChecklistVersion, expected: string | null): Promise<void>
  /** Deletes the draft, or only the one last changed at `expected`. Says whether it did. */
  deleteDraft(guidelineId: string, expected?: string): Promise<boolean>
  /** Which PDF a saved version belongs to. Its questions never change. */
  setBasedOn(id: string, pdf: PdfRef): Promise<void>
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
