import type { LibraryItem } from './itemMatch.js'
import type { Meaning } from './meaning.js'
import type { SuggestionDraft } from './suggest.js'

export type SuggestionStatus = 'pending' | 'accepted' | 'rejected'

export interface Suggestion extends SuggestionDraft {
  id: string
  guidelineId: string
  /** The newer version, which made the change. */
  versionId: string
  status: SuggestionStatus
  decidedBy: string | null
  decidedAt: string | null
  createdAt: string
}

export type ItemPatch = Partial<Pick<LibraryItem, 'itemDescription' | 'verbatimClauseText' | 'category' | 'severity' | 'reference'>>

/** What the checklist suggestions and the meaning of changes are kept in. Only the library's own checklists, never an audit's copy. */
export interface ReviewRepository {
  listItems(guidelineId: string): Promise<LibraryItem[]>
  addItem(guidelineId: string, item: LibraryItem): Promise<void>
  patchItem(guidelineId: string, itemId: string, patch: ItemPatch): Promise<void>
  deleteItem(guidelineId: string, itemId: string): Promise<void>
  /** The library shows a guideline's items under these, in this order. */
  listCategories(guidelineId: string): Promise<string[]>
  saveCategories(guidelineId: string, categories: readonly string[]): Promise<void>

  /** What AI said before, by change key. */
  listMeanings(guidelineId: string): Promise<Map<string, Meaning>>
  saveMeanings(guidelineId: string, meanings: ReadonlyMap<string, Meaning>): Promise<void>

  /** Newest first. */
  listSuggestions(guidelineId: string): Promise<Suggestion[]>
  /** How many wait for a decision, by guideline. */
  countPending(): Promise<Map<string, number>>
  /** Puts new suggestions in place of the undecided ones of a version. */
  replacePending(versionId: string, suggestions: readonly Suggestion[]): Promise<void>
  /** Decides a suggestion that nobody decided yet. False when someone did. */
  decide(id: string, decision: Pick<Suggestion, 'status' | 'decidedBy' | 'decidedAt'> & Partial<Pick<Suggestion, 'question' | 'clauseText'>>): Promise<boolean>
  /** Notes which item an accepted new item became. */
  linkItem(id: string, itemId: string): Promise<void>
  /** Opens a decision again, when it could not be carried out. */
  reopen(id: string): Promise<void>
}
