// In-memory stand-in for the library's checklist items, the stored meanings and the suggestions.
import type { LibraryItem } from '../../src/features/guidelineTracking/itemMatch.js'
import type { Meaning } from '../../src/features/guidelineTracking/meaning.js'
import type { ReviewRepository, Suggestion } from '../../src/features/guidelineTracking/reviewRepository.js'

export interface MemoryReview {
  repo: ReviewRepository
  items: Map<string, LibraryItem>
  meanings: Map<string, Meaning>
  suggestions: Map<string, Suggestion>
  /** The categories the library lists for the guideline. */
  categories: { list: string[] }
}

/** One guideline's items, under any guideline id. */
export function createMemoryReview(list: LibraryItem[] = []): MemoryReview {
  const items = new Map(list.map((i) => [i.itemId, i]))
  const meanings = new Map<string, Meaning>()
  const suggestions = new Map<string, Suggestion>()
  const categories = { list: [...new Set(list.map((i) => i.category))] }
  const repo: ReviewRepository = {
    listItems: async () => [...items.values()],
    addItem: async (_id, item) => void items.set(item.itemId, item),
    patchItem: async (_g, id, patch) => {
      const item = items.get(id)
      if (item) items.set(id, { ...item, ...patch })
    },
    deleteItem: async (_g, id) => void items.delete(id),
    listCategories: async () => [...categories.list],
    saveCategories: async (_id, next) => {
      categories.list = [...next]
    },
    listMeanings: async () => new Map(meanings),
    saveMeanings: async (_id, found) => found.forEach((m, key) => meanings.set(key, m)),
    listSuggestions: async (id) => [...suggestions.values()].filter((s) => s.guidelineId === id),
    countPending: async () => {
      const counts = new Map<string, number>()
      for (const s of suggestions.values()) if (s.status === 'pending') counts.set(s.guidelineId, (counts.get(s.guidelineId) ?? 0) + 1)
      return counts
    },
    replacePending: async (versionId, next) => {
      for (const s of [...suggestions.values()]) if (s.versionId === versionId && s.status === 'pending') suggestions.delete(s.id)
      next.forEach((s) => suggestions.set(s.id, s))
    },
    decide: async (id, decision) => {
      const s = suggestions.get(id)
      if (!s || s.status !== 'pending') return false
      suggestions.set(id, { ...s, ...decision })
      return true
    },
    linkItem: async (id, itemId) => {
      const s = suggestions.get(id)
      if (s) suggestions.set(id, { ...s, itemId })
    },
    reopen: async (id) => {
      const s = suggestions.get(id)
      if (s) suggestions.set(id, { ...s, status: 'pending', decidedAt: null, decidedBy: null })
    },
  }
  return { repo, items, meanings, suggestions, categories }
}
