/** Where a checklist item can be checked, and what must be set up first. Sorted once by the AI and stored with the item. */
export const PLACE_GROUPS = ['public', 'look', 'try', 'word', 'documents', 'code', 'device', 'event'] as const
export type PlaceGroup = (typeof PLACE_GROUPS)[number]

export const NEEDS = ['account', 'child', 'young', 'adult', 'parent', 'second', 'fresh', 'change', 'signup', 'signedout', 'content', 'location', 'delete'] as const
export type Need = (typeof NEEDS)[number]

/** What kind of opinion the item asks for, or none: a fact, seen or not seen. */
export const MEASURES = ['none', 'plain', 'steps', 'visual', 'other'] as const
export type Measure = (typeof MEASURES)[number]

export interface ItemPlace {
  group: PlaceGroup
  /** The part of the app or the public page where it shows. */
  part: string | null
  needs: readonly Need[]
  measure: Measure
  why: string
  /** Of the text it was sorted from: an item that was changed since is sorted again. */
  textHash: string
}
