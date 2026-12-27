import { randomUUID } from 'node:crypto'
import { VersionConflict, type ChecklistVersion, type ChecklistVersionRepository, type VersionItem } from './checklistVersionRepository.js'
import type { LibraryItem } from './itemMatch.js'
import type { TrackingRepository } from './repository.js'
import type { ReviewRepository } from './reviewRepository.js'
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
type Draft = Pick<ChecklistVersion, 'items' | 'categories'>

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
  /** Saves unsaved changes as v1.x before a new PDF's suggestions arrive. Null when there were none. */
  freezeBeforeNewPdf(guidelineId: string): Promise<{ id: string; number: string } | null>
  items(guidelineId: string, versionId: string): Promise<{ number: string; items: VersionItem[] }>
  /** The draft's questions, or the newest version's. What suggestions are matched against. */
  currentItems(guidelineId: string): Promise<VersionItem[]>
  currentCategories(guidelineId: string): Promise<string[]>
  /** Changes the draft as given, starting it if needed. Nothing is tidied up. */
  /** fromNewPdf: the change comes from a newer PDF's suggestions, so the next save takes that PDF's number (v2.0). */
  changeDraft(guidelineId: string, change: (draft: Draft) => Draft, userId: string | null, options?: { fromNewPdf?: boolean }): Promise<void>
}

export interface ChecklistVersionDeps {
  repo: ChecklistVersionRepository
  tracking: Pick<TrackingRepository, 'listVersions'>
  now?: () => Date
  newId?: () => string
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
function tidy(categories: readonly string[], items: readonly VersionItem[]): string[] {
  const used = new Set(items.map((i) => i.category))
  const kept = categories.filter((c) => used.has(c))
  return [...kept, ...[...used].filter((c) => !kept.includes(c))]
}

export function createChecklistVersions({ repo, tracking, now = () => new Date(), newId = randomUUID }: ChecklistVersionDeps): ChecklistVersions {
  const stamp = () => now().toISOString()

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
        id: newId(), guidelineId, major: 1, minor: 0, items, categories: tidy(await repo.liveCategories(guidelineId), items),
        basedOnVersionId: first?.id ?? null, basedOnVersionNo: first?.versionNo ?? null, basedOnLabel: first?.label ?? null,
        restoredFrom: null, createdBy: null, createdAt: at, updatedAt: at,
      })
    } catch (err) {
      if (!(err instanceof VersionConflict)) throw err
    }
    return repo.listSaved(guidelineId)
  }

  // The first number is the PDF version the checklist is made from; the second counts edits on top of it.
  // Only a draft holding a newer PDF's accepted changes (marked by changeDraft) moves to that PDF's number.
  async function nextNumber(guidelineId: string, latest: ChecklistVersion | undefined, draft: ChecklistVersion | null) {
    if (!latest) {
      const newest = (await pdfsNewestFirst(guidelineId))[0] ?? null
      return { major: Math.max(1, newest?.versionNo ?? 1), minor: 0, basedOnVersionId: newest?.id ?? null, basedOnVersionNo: newest?.versionNo ?? null, basedOnLabel: newest?.label ?? null }
    }
    if (draft?.basedOnVersionNo != null && draft.basedOnVersionNo > latest.major!) {
      const { basedOnVersionId, basedOnVersionNo, basedOnLabel } = draft
      return { major: basedOnVersionNo, minor: 0, basedOnVersionId, basedOnVersionNo, basedOnLabel }
    }
    const { basedOnVersionId, basedOnVersionNo, basedOnLabel } = draft?.basedOnVersionNo != null ? draft : latest
    return { major: latest.major!, minor: latest.minor! + 1, basedOnVersionId, basedOnVersionNo, basedOnLabel }
  }

  const empty: Draft = { items: [], categories: [] }
  const contentOf = (v: ChecklistVersion | undefined): Draft => (v ? { items: v.items, categories: v.categories } : empty)
  const differs = (draft: Draft, latest: Draft) => {
    const c = changesBetween(latest.items, draft.items)
    return c.added + c.edited + c.removed > 0 || !sameList(draft.items.map((i) => i.itemId), latest.items.map((i) => i.itemId)) || !sameList(draft.categories, latest.categories)
  }

  async function startDraft(guidelineId: string, userId: string | null): Promise<ChecklistVersion> {
    const found = await repo.getDraft(guidelineId)
    if (found) return found
    const latest = (await ensureFirst(guidelineId))[0]
    const at = stamp()
    return {
      id: newId(), guidelineId, major: null, minor: null, ...contentOf(latest), basedOnVersionId: null, basedOnVersionNo: null, basedOnLabel: null,
      restoredFrom: null, createdBy: userId, createdAt: at, updatedAt: at,
    }
  }

  async function changeDraft(guidelineId: string, change: (draft: Draft) => Draft, userId: string | null, { fromNewPdf = false } = {}): Promise<void> {
    const draft = await startDraft(guidelineId, userId)
    const marked = fromNewPdf ? await newerPdf(guidelineId, draft) : null
    await repo.putDraft({ ...draft, ...marked, ...change({ items: draft.items, categories: draft.categories }), updatedAt: stamp() })
  }

  /** The newest PDF, as "made from" fields, when it is newer than the PDF the draft's questions come from. */
  async function newerPdf(guidelineId: string, draft: ChecklistVersion) {
    const latest = (await repo.listSaved(guidelineId))[0]
    const newest = (await pdfsNewestFirst(guidelineId))[0]
    if (!latest || !newest) return null
    const madeFrom = draft.basedOnVersionNo ?? latest.basedOnVersionNo ?? latest.major!
    if (newest.versionNo <= madeFrom) return null
    return { basedOnVersionId: newest.id, basedOnVersionNo: newest.versionNo, basedOnLabel: newest.label }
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
    await changeDraft(guidelineId, (draft) => {
      const items = change(draft)
      return { items, categories: tidy(draft.categories, items) }
    }, userId)
    return view(guidelineId)
  }

  const notInDraft = () => new TrackingError(404, 'This question is not in the draft. Reload the page.')

  async function save(guidelineId: string, userId: string | null) {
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
    await repo.deleteDraft(guidelineId)
    return { id: version.id, number: numberOf(version) }
  }

  /** An older version's questions as the draft, still made from its own PDF, so the PDFs after it are still offered. */
  async function draftOf(guidelineId: string, versionId: string, userId: string): Promise<void> {
    const old = await savedVersion(guidelineId, versionId)
    const latest = contentOf((await ensureFirst(guidelineId))[0])
    const draft = await repo.getDraft(guidelineId)
    if (draft && differs(draft, latest)) throw new TrackingError(409, 'Save or discard your changes first.')
    if (!differs(old, latest)) throw new TrackingError(409, 'This version is already the current checklist.')
    const at = stamp()
    await repo.putDraft({ ...old, id: draft?.id ?? newId(), major: null, minor: null, restoredFrom: old.id, createdBy: userId, createdAt: at, updatedAt: at })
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
      return {
        versions: saved.map((v, at) => ({
          id: v.id,
          number: numberOf(v),
          createdAt: v.createdAt,
          createdBy: v.createdBy ? names.get(v.createdBy) ?? null : null,
          basedOn: v.basedOnVersionNo === null ? null : { versionNo: v.basedOnVersionNo, label: v.basedOnLabel, deleted: v.basedOnVersionId === null },
          restoredFrom: v.restoredFrom ? numberById.get(v.restoredFrom) ?? null : null,
          itemCount: v.items.length,
          changes: saved[at + 1] ? changesBetween(saved[at + 1].items, v.items) : null,
        })),
        draft: draft ? {
          changes: changesBetween(contentOf(saved[0]).items, draft.items),
          updatedAt: draft.updatedAt,
          madeFrom: draft.basedOnVersionNo ?? saved[0]?.basedOnVersionNo ?? null,
        } : null,
        next: numberOf(await nextNumber(guidelineId, saved[0], await repo.getDraft(guidelineId))),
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

    discard: (guidelineId) => repo.deleteDraft(guidelineId),

    save,

    async restore(guidelineId, versionId, userId) {
      await draftOf(guidelineId, versionId, userId)
      return save(guidelineId, userId)
    },

    async draftFrom(guidelineId, versionId, userId) {
      await draftOf(guidelineId, versionId, userId)
      return view(guidelineId)
    },

    async freezeBeforeNewPdf(guidelineId) {
      const draft = await repo.getDraft(guidelineId)
      if (!draft || !differs(draft, contentOf((await ensureFirst(guidelineId))[0]))) return null
      return save(guidelineId, draft.createdBy)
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
  }
}

const asVersionItem = (item: LibraryItem): VersionItem => ({ itemCode: null, rowType: null, evidenceSource: null, ...item })

/** The review storage, with its questions and categories in the draft: accepted suggestions wait there for a save. */
const FROM_NEW_PDF = { fromNewPdf: true }

export function withChecklistDraft(review: ReviewRepository, versions: ChecklistVersions): ReviewRepository {
  return {
    ...review,
    listItems: (guidelineId) => versions.currentItems(guidelineId),
    addItem: (guidelineId, item) => versions.changeDraft(guidelineId, (d) => ({ ...d, items: [...d.items, asVersionItem(item)] }), null, FROM_NEW_PDF),
    patchItem: (guidelineId, itemId, patch) =>
      versions.changeDraft(guidelineId, (d) => ({ ...d, items: d.items.map((i) => (i.itemId === itemId ? { ...i, ...patch } : i)) }), null, FROM_NEW_PDF),
    deleteItem: (guidelineId, itemId) => versions.changeDraft(guidelineId, (d) => ({ ...d, items: d.items.filter((i) => i.itemId !== itemId) }), null, FROM_NEW_PDF),
    listCategories: (guidelineId) => versions.currentCategories(guidelineId),
    saveCategories: (guidelineId, categories) => versions.changeDraft(guidelineId, (d) => ({ ...d, categories: [...categories] }), null, FROM_NEW_PDF),
  }
}
