import { randomUUID } from 'node:crypto'
import { DraftConflict, VersionConflict, type ChecklistVersion, type ChecklistVersionRepository, type PdfRef, type VersionItem } from './checklistVersionRepository.js'
import type { TrackingRepository } from './repository.js'
import { TrackingError } from './trackingError.js'

export interface ChangeCount { added: number; edited: number; removed: number }

export interface SavedSummary {
  id: string
  number: string
  createdAt: string
  /** The name of whoever saved it. */
  createdBy: string | null
  basedOn: { versionNo: number; label: string | null; deleted: boolean } | null
  /** The number of the version it restores. */
  restoredFrom: string | null
  itemCount: number
  /** Against the version before. Null on the oldest. */
  changes: ChangeCount | null
}

export interface VersionList {
  versions: SavedSummary[]
  /** madeFrom: the number of the PDF version the draft's questions come from. */
  draft: { changes: ChangeCount; updatedAt: string; madeFrom: number | null } | null
  /** The number the next save gets. */
  next: string
}

export type DraftStatus = 'same' | 'edited' | 'added'
export interface DraftView {
  current: string | null
  next: string
  items: (VersionItem & { status: DraftStatus })[]
  /** In the newest version, not in the draft. */
  removed: VersionItem[]
  categories: string[]
  changes: ChangeCount
  hasChanges: boolean
}

export type ItemEdit = Partial<Pick<VersionItem, 'itemDescription' | 'category' | 'severity' | 'reference'>>
export type NewItem = Pick<VersionItem, 'itemDescription' | 'category' | 'severity' | 'reference'>
export type Draft = Pick<ChecklistVersion, 'items' | 'categories'>

export interface ChecklistVersions {
  list(guidelineId: string): Promise<VersionList>
  draft(guidelineId: string): Promise<DraftView>
  editItem(guidelineId: string, itemId: string, edit: ItemEdit, userId: string): Promise<DraftView>
  addItem(guidelineId: string, item: NewItem, userId: string): Promise<DraftView>
  removeItem(guidelineId: string, itemId: string, userId: string): Promise<DraftView>
  bringBack(guidelineId: string, itemId: string, userId: string): Promise<DraftView>
  discard(guidelineId: string): Promise<void>
  save(guidelineId: string, userId: string | null): Promise<{ id: string; number: string }>
  restore(guidelineId: string, versionId: string, userId: string): Promise<{ id: string; number: string }>
  /** Puts an older version's questions in the draft, unsaved, to be edited and saved as the next version. */
  draftFrom(guidelineId: string, versionId: string, userId: string): Promise<DraftView>
  items(guidelineId: string, versionId: string): Promise<{ number: string; items: VersionItem[] }>
  /** The draft's questions, or the newest version's. */
  currentItems(guidelineId: string): Promise<VersionItem[]>
  currentCategories(guidelineId: string): Promise<string[]>
  /** Changes the draft as given (`latest`: the newest saved checklist), starting it if needed. Nothing is tidied up, and the lock is not looked at. */
  changeDraft(guidelineId: string, change: (draft: Draft, latest: Draft) => Draft, userId: string | null): Promise<void>
  /** Puts a finished AI update in the draft. The next save takes the number of its PDF (v2.0). */
  fillDraft(guidelineId: string, content: Draft, madeFrom: PdfRef, userId: string | null): Promise<void>
  /** Whether the draft holds a finished AI update from this PDF. */
  isDraftFrom(guidelineId: string, versionId: string | null): Promise<boolean>
  /** The draft holds only edits by hand from now on: the next save counts on from the last version (v1.1). */
  forgetUpdate(guidelineId: string): Promise<void>
  hasUnsavedChanges(guidelineId: string): Promise<boolean>
  /** The PDF the current checklist was made from, with its number of today. Null when that is not known. */
  madeFromOf(guidelineId: string): Promise<PdfRef | null>
  setMadeFrom(guidelineId: string, versionId: string): Promise<void>
}

/** Refuses changes by hand while an AI update is working on the checklist, and replacing the draft while its result is reviewed. */
export interface EditGuard {
  assertEditable(guidelineId: string, what?: 'edit' | 'replace'): Promise<void>
}

export interface ChecklistVersionDeps {
  repo: ChecklistVersionRepository
  tracking: Pick<TrackingRepository, 'listVersions'>
  now?: () => Date
  newId?: () => string
  guard?: EditGuard
}

const CONTENT: readonly (keyof VersionItem)[] = ['itemDescription', 'category', 'severity', 'reference', 'verbatimClauseText', 'itemName', 'helpText', 'answerOptions', 'itemCode', 'rowType', 'evidenceSource']
const LEADING_NUMBER = /^\s*\d+(\.\d+)*/

const numberOf = (v: Pick<ChecklistVersion, 'major' | 'minor'>): string => `${v.major}.${v.minor}`
const sameItem = (a: VersionItem, b: VersionItem) => CONTENT.every((key) => (a[key] ?? null) === (b[key] ?? null))
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** "1.0 (Excel Import)" → "1.1 (Excel Import)". Text without a leading number becomes the number. */
export function replaceNumber(text: string | null, number: string): string {
  return text && LEADING_NUMBER.test(text) ? text.replace(LEADING_NUMBER, number) : number
}

function changesBetween(older: readonly VersionItem[], newer: readonly VersionItem[]): ChangeCount {
  const before = new Map(older.map((i) => [i.itemId, i]))
  const after = new Set(newer.map((i) => i.itemId))
  let added = 0
  let edited = 0
  for (const i of newer) {
    const was = before.get(i.itemId)
    if (!was) added += 1
    else if (!sameItem(was, i)) edited += 1
  }
  return { added, edited, removed: older.filter((i) => !after.has(i.itemId)).length }
}

/** The categories in use: kept in their order, new ones at the end. */
export function tidyCategories(categories: readonly string[], items: readonly VersionItem[]): string[] {
  const used = new Set(items.map((i) => i.category))
  const kept = categories.filter((c) => used.has(c))
  return [...kept, ...[...used].filter((c) => !kept.includes(c))]
}

export function createChecklistVersions({ repo, tracking, now = () => new Date(), newId = randomUUID, guard = { assertEditable: async () => undefined } }: ChecklistVersionDeps): ChecklistVersions {
  const stamp = () => now().toISOString()
  /** Later than the last change, also within one millisecond: it is how a draft is recognised. */
  const stampAfter = (last: string) => new Date(Math.max(now().getTime(), Date.parse(last) + 1)).toISOString()

  async function pdfsNewestFirst(guidelineId: string) {
    return [...await tracking.listVersions(guidelineId)].sort((a, b) => b.versionNo - a.versionNo)
  }

  /** Today's checklist of a guideline with questions and no saved version becomes its v1.0. */
  async function ensureFirst(guidelineId: string): Promise<ChecklistVersion[]> {
    const saved = await repo.listSaved(guidelineId)
    if (saved.length > 0) return saved
    const items = await repo.liveItems(guidelineId)
    if (items.length === 0) return saved
    const first = (await pdfsNewestFirst(guidelineId)).at(-1) ?? null
    const at = stamp()
    try {
      await repo.insertSaved({
        id: newId(), guidelineId, major: 1, minor: 0, items, categories: tidyCategories(await repo.liveCategories(guidelineId), items),
        basedOnVersionId: first?.id ?? null, basedOnVersionNo: first?.versionNo ?? null, basedOnLabel: first?.label ?? null,
        restoredFrom: null, createdBy: null, createdAt: at, updatedAt: at,
      })
    } catch (err) {
      if (!(err instanceof VersionConflict)) throw err
    }
    return repo.listSaved(guidelineId)
  }

  type MadeFrom = Pick<ChecklistVersion, 'basedOnVersionId' | 'basedOnVersionNo' | 'basedOnLabel'>
  const NO_PDF: MadeFrom = { basedOnVersionId: null, basedOnVersionNo: null, basedOnLabel: null }

  /** The PDF as it is called today: adding an older edition moves the numbers. What was kept counts once the PDF is gone. */
  function pdfRef(made: MadeFrom | undefined, pdfs: readonly { id: string; versionNo: number; label: string | null }[]): PdfRef | null {
    if (!made || made.basedOnVersionNo === null) return null
    const pdf = pdfs.find((p) => p.id === made.basedOnVersionId)
    return pdf ? { id: pdf.id, versionNo: pdf.versionNo, label: pdf.label } : { id: null, versionNo: made.basedOnVersionNo, label: made.basedOnLabel }
  }

  /** An AI update marks its draft with its PDF. A restored version keeps its own PDF, but is no update. */
  const isUpdate = (draft: ChecklistVersion | null) => draft !== null && draft.basedOnVersionNo !== null && draft.restoredFrom === null

  // The first number is the PDF version the checklist is made from; the second counts edits on top of it.
  // Only an AI update moves to a newer PDF's number.
  async function nextNumber(guidelineId: string, latest: ChecklistVersion | undefined, draft: ChecklistVersion | null) {
    const source = draft && (isUpdate(draft) || draft.restoredFrom !== null) ? draft : latest
    const pdf = pdfRef(source, await pdfsNewestFirst(guidelineId))
    const madeFrom: MadeFrom = pdf ? { basedOnVersionId: pdf.id, basedOnVersionNo: pdf.versionNo, basedOnLabel: pdf.label } : NO_PDF
    const isNewPdf = isUpdate(draft) && pdf !== null && pdf.versionNo > (latest?.major ?? 0)
    if (isNewPdf) return { major: pdf.versionNo, minor: 0, ...madeFrom }
    return latest ? { major: latest.major!, minor: latest.minor! + 1, ...madeFrom } : { major: 1, minor: 0, ...madeFrom }
  }

  const empty: Draft = { items: [], categories: [] }
  const contentOf = (v: ChecklistVersion | undefined): Draft => (v ? { items: v.items, categories: v.categories } : empty)
  const differs = (draft: Draft, latest: Draft) => {
    const c = changesBetween(latest.items, draft.items)
    return c.added + c.edited + c.removed > 0 || !sameList(draft.items.map((i) => i.itemId), latest.items.map((i) => i.itemId)) || !sameList(draft.categories, latest.categories)
  }

  async function putDraft(draft: ChecklistVersion, expected: string | null): Promise<void> {
    try {
      await repo.putDraft(draft, expected)
    } catch (err) {
      if (err instanceof DraftConflict) throw new TrackingError(409, 'Someone else changed this draft a moment ago. Reload to see it.')
      throw err
    }
  }

  function newDraft(guidelineId: string, content: Draft, userId: string | null): ChecklistVersion {
    const at = stamp()
    return { id: newId(), guidelineId, major: null, minor: null, ...content, ...NO_PDF, restoredFrom: null, createdBy: userId, createdAt: at, updatedAt: at }
  }

  async function changeDraft(guidelineId: string, change: (draft: Draft, latest: Draft) => Draft, userId: string | null): Promise<void> {
    const found = await repo.getDraft(guidelineId)
    const latest = contentOf((await ensureFirst(guidelineId))[0])
    const draft = found ?? newDraft(guidelineId, latest, userId)
    const content = change({ items: draft.items, categories: draft.categories }, latest)
    await putDraft({ ...draft, ...content, ...(found ? { updatedAt: stampAfter(found.updatedAt) } : {}) }, found?.updatedAt ?? null)
  }

  /** The draft, when there is one, for something that replaces it: refused while it holds changes. */
  async function replaceable(guidelineId: string, latest: ChecklistVersion | undefined): Promise<ChecklistVersion | null> {
    const draft = await repo.getDraft(guidelineId)
    if (draft && differs(draft, contentOf(latest))) throw new TrackingError(409, 'Save or discard your changes first.')
    return draft
  }

  async function replaceDraft(next: ChecklistVersion, old: ChecklistVersion | null): Promise<void> {
    await putDraft(old ? { ...next, id: old.id, updatedAt: stampAfter(old.updatedAt) } : next, old?.updatedAt ?? null)
  }

  async function view(guidelineId: string): Promise<DraftView> {
    const saved = await ensureFirst(guidelineId)
    const latest = contentOf(saved[0])
    const draft = (await repo.getDraft(guidelineId)) ?? latest
    const before = new Map(latest.items.map((i) => [i.itemId, i]))
    const kept = new Set(draft.items.map((i) => i.itemId))
    const changes = changesBetween(latest.items, draft.items)
    return {
      current: saved[0] ? numberOf(saved[0]) : null,
      next: numberOf(await nextNumber(guidelineId, saved[0], await repo.getDraft(guidelineId))),
      items: draft.items.map((i) => {
        const was = before.get(i.itemId)
        return { ...i, status: !was ? 'added' : sameItem(was, i) ? 'same' : 'edited' }
      }),
      removed: latest.items.filter((i) => !kept.has(i.itemId)),
      categories: draft.categories,
      changes,
      hasChanges: differs(draft, latest),
    }
  }

  async function editDraft(guidelineId: string, userId: string, change: (draft: Draft) => VersionItem[]): Promise<DraftView> {
    await guard.assertEditable(guidelineId)
    await changeDraft(guidelineId, (draft) => {
      const items = change(draft)
      return { items, categories: tidyCategories(draft.categories, items) }
    }, userId)
    return view(guidelineId)
  }

  const notInDraft = () => new TrackingError(404, 'This question is not in the draft. Reload the page.')

  async function save(guidelineId: string, userId: string | null) {
    await guard.assertEditable(guidelineId)
    const saved = await ensureFirst(guidelineId)
    const draft = await repo.getDraft(guidelineId)
    if (!draft || !differs(draft, contentOf(saved[0]))) throw new TrackingError(409, 'There are no changes to save.')
    const number = await nextNumber(guidelineId, saved[0], draft)
    // In this order a save that fails halfway can be done again: the library only ever becomes the draft.
    await repo.applyLive(guidelineId, draft.items, draft.categories)
    const at = stamp()
    const version: ChecklistVersion = { ...draft, ...number, id: newId(), createdBy: userId, createdAt: at, updatedAt: at }
    try {
      await repo.insertSaved(version)
    } catch (err) {
      if (err instanceof VersionConflict) throw new TrackingError(409, 'Someone saved a new version a moment ago. Reload to see it.')
      throw err
    }
    await repo.setGuidelineVersion(guidelineId, replaceNumber(await repo.guidelineVersionText(guidelineId), numberOf(version)))
    // A change that came in during the save stays, as the next draft.
    await repo.deleteDraft(guidelineId, draft.updatedAt)
    return { id: version.id, number: numberOf(version) }
  }

  /** An older version's questions as the draft, still made from its own PDF, so the PDFs after it are still offered. */
  async function draftOf(guidelineId: string, versionId: string, userId: string): Promise<void> {
    await guard.assertEditable(guidelineId, 'replace')
    const old = await savedVersion(guidelineId, versionId)
    const latest = (await ensureFirst(guidelineId))[0]
    const draft = await replaceable(guidelineId, latest)
    if (!differs(old, contentOf(latest))) throw new TrackingError(409, 'This version is already the current checklist.')
    const { basedOnVersionId, basedOnVersionNo, basedOnLabel } = old
    await replaceDraft({ ...newDraft(guidelineId, contentOf(old), userId), basedOnVersionId, basedOnVersionNo, basedOnLabel, restoredFrom: old.id }, draft)
  }

  async function savedVersion(guidelineId: string, versionId: string): Promise<ChecklistVersion> {
    const found = await repo.getSaved(guidelineId, versionId)
    if (!found || found.major === null) throw new TrackingError(404, 'This checklist version does not exist. Reload the page.')
    return found
  }

  return {
    async list(guidelineId) {
      const saved = await ensureFirst(guidelineId)
      const names = await repo.userNames([...new Set(saved.flatMap((v) => (v.createdBy ? [v.createdBy] : [])))])
      const numberById = new Map(saved.map((v) => [v.id, numberOf(v)]))
      const draft = await repo.getDraft(guidelineId)
      const pdfs = await pdfsNewestFirst(guidelineId)
      const basedOn = (v: ChecklistVersion) => {
        const pdf = pdfRef(v, pdfs)
        return pdf && { versionNo: pdf.versionNo, label: pdf.label, deleted: pdf.id === null }
      }
      return {
        versions: saved.map((v, at) => ({
          id: v.id,
          number: numberOf(v),
          createdAt: v.createdAt,
          createdBy: v.createdBy ? names.get(v.createdBy) ?? null : null,
          basedOn: basedOn(v),
          restoredFrom: v.restoredFrom ? numberById.get(v.restoredFrom) ?? null : null,
          itemCount: v.items.length,
          changes: saved[at + 1] ? changesBetween(saved[at + 1].items, v.items) : null,
        })),
        draft: draft ? {
          changes: changesBetween(contentOf(saved[0]).items, draft.items),
          updatedAt: draft.updatedAt,
          madeFrom: (pdfRef(draft, pdfs) ?? pdfRef(saved[0], pdfs))?.versionNo ?? null,
        } : null,
        next: numberOf(await nextNumber(guidelineId, saved[0], draft)),
      }
    },

    draft: view,

    editItem: (guidelineId, itemId, edit, userId) => editDraft(guidelineId, userId, ({ items }) => {
      if (!items.some((i) => i.itemId === itemId)) throw notInDraft()
      return items.map((i) => (i.itemId === itemId ? { ...i, ...edit } : i))
    }),

    async addItem(guidelineId, item, userId) {
      const itemId = newId()
      return editDraft(guidelineId, userId, ({ items }) => [...items, {
        itemId, ...item, itemName: null, helpText: null, answerOptions: null, verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: null,
      }])
    },

    removeItem: (guidelineId, itemId, userId) => editDraft(guidelineId, userId, ({ items }) => {
      if (!items.some((i) => i.itemId === itemId)) throw notInDraft()
      return items.filter((i) => i.itemId !== itemId)
    }),

    async bringBack(guidelineId, itemId, userId) {
      const latest = (await ensureFirst(guidelineId))[0]
      const was = latest?.items.find((i) => i.itemId === itemId)
      return editDraft(guidelineId, userId, ({ items }) => {
        if (!was || items.some((i) => i.itemId === itemId)) throw new TrackingError(404, 'This question was not removed. Reload the page.')
        return [...items, was]
      })
    },

    async discard(guidelineId) {
      await guard.assertEditable(guidelineId)
      await repo.deleteDraft(guidelineId)
    },

    save,

    async restore(guidelineId, versionId, userId) {
      await draftOf(guidelineId, versionId, userId)
      return save(guidelineId, userId)
    },

    async draftFrom(guidelineId, versionId, userId) {
      await draftOf(guidelineId, versionId, userId)
      return view(guidelineId)
    },

    async items(guidelineId, versionId) {
      const found = await savedVersion(guidelineId, versionId)
      return { number: numberOf(found), items: found.items }
    },

    async currentItems(guidelineId) {
      return ((await repo.getDraft(guidelineId)) ?? contentOf((await ensureFirst(guidelineId))[0])).items
    },

    async currentCategories(guidelineId) {
      return ((await repo.getDraft(guidelineId)) ?? contentOf((await ensureFirst(guidelineId))[0])).categories
    },

    changeDraft,

    async fillDraft(guidelineId, content, { id, versionNo, label }, userId) {
      const old = await replaceable(guidelineId, (await ensureFirst(guidelineId))[0])
      await replaceDraft({ ...newDraft(guidelineId, content, userId), basedOnVersionId: id, basedOnVersionNo: versionNo, basedOnLabel: label }, old)
    },

    async isDraftFrom(guidelineId, versionId) {
      const draft = await repo.getDraft(guidelineId)
      return isUpdate(draft) && draft!.basedOnVersionId === versionId
    },

    async forgetUpdate(guidelineId) {
      const draft = await repo.getDraft(guidelineId)
      if (draft && isUpdate(draft)) await putDraft({ ...draft, ...NO_PDF, updatedAt: stampAfter(draft.updatedAt) }, draft.updatedAt)
    },

    async hasUnsavedChanges(guidelineId) {
      const draft = await repo.getDraft(guidelineId)
      return draft !== null && differs(draft, contentOf((await ensureFirst(guidelineId))[0]))
    },

    async madeFromOf(guidelineId) {
      return pdfRef((await ensureFirst(guidelineId))[0], await pdfsNewestFirst(guidelineId))
    },

    async setMadeFrom(guidelineId, versionId) {
      const pdf = (await pdfsNewestFirst(guidelineId)).find((p) => p.id === versionId)
      if (!pdf) throw new TrackingError(404, 'This PDF version does not exist. Reload the page.')
      const latest = (await ensureFirst(guidelineId))[0]
      if (latest) await repo.setBasedOn(latest.id, { id: pdf.id, versionNo: pdf.versionNo, label: pdf.label })
    },
  }
}
