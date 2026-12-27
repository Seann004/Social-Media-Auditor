// In-memory stand-in for the checklist versions, the draft and the library's own checklist, with the database's rules:
// a saved number once per guideline, one draft per guideline.
import {
  DraftConflict, VersionConflict, type ChecklistVersion, type ChecklistVersionRepository, type VersionItem,
} from '../../src/features/guidelineTracking/checklistVersionRepository.js'

export interface MemoryChecklistVersions {
  repo: ChecklistVersionRepository
  saved: ChecklistVersion[]
  drafts: Map<string, ChecklistVersion>
  live: Map<string, VersionItem[]>
  liveCategories: Map<string, string[]>
  versionText: Map<string, string | null>
  names: Map<string, string>
}

const copy = <T>(value: T): T => structuredClone(value)
const newestFirst = (a: ChecklistVersion, b: ChecklistVersion) => (b.major! - a.major!) || (b.minor! - a.minor!)

export function createMemoryChecklistVersions(): MemoryChecklistVersions {
  const saved: ChecklistVersion[] = []
  const drafts = new Map<string, ChecklistVersion>()
  const live = new Map<string, VersionItem[]>()
  const liveCategories = new Map<string, string[]>()
  const versionText = new Map<string, string | null>()
  const names = new Map<string, string>()
  const repo: ChecklistVersionRepository = {
    listSaved: async (g) => copy(saved.filter((v) => v.guidelineId === g).sort(newestFirst)),
    getSaved: async (g, id) => copy(saved.find((v) => v.guidelineId === g && v.id === id) ?? null),
    getDraft: async (g) => copy(drafts.get(g) ?? null),
    putDraft: async (draft, expected) => {
      if ((drafts.get(draft.guidelineId)?.updatedAt ?? null) !== expected) throw new DraftConflict()
      drafts.set(draft.guidelineId, copy(draft))
    },
    deleteDraft: async (g, expected) => (expected === undefined || drafts.get(g)?.updatedAt === expected) && drafts.delete(g),
    setBasedOn: async (id, pdf) => {
      const at = saved.findIndex((v) => v.id === id)
      saved[at] = { ...saved[at], basedOnVersionId: pdf.id, basedOnVersionNo: pdf.versionNo, basedOnLabel: pdf.label }
    },
    insertSaved: async (version) => {
      if (saved.some((v) => v.guidelineId === version.guidelineId && v.major === version.major && v.minor === version.minor)) throw new VersionConflict()
      saved.push(copy(version))
    },
    liveItems: async (g) => copy(live.get(g) ?? []),
    liveCategories: async (g) => copy(liveCategories.get(g) ?? []),
    applyLive: async (g, items, categories) => {
      live.set(g, copy([...items]))
      liveCategories.set(g, [...categories])
    },
    guidelineVersionText: async (g) => versionText.get(g) ?? null,
    setGuidelineVersion: async (g, text) => void versionText.set(g, text),
    userNames: async (ids) => new Map(ids.filter((id) => names.has(id)).map((id) => [id, names.get(id)!])),
  }
  return { repo, saved, drafts, live, liveCategories, versionText, names }
}
