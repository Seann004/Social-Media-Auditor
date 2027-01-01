/** The ticks of the Assign work tab, before they are saved. Every change gives a new draft. */
import type { Assignment, HeadWork, WorkChange, WorkItem } from './types'

export interface WorkDraft {
  /** Who does what, as `item|auditor`. An item that is off keeps its auditors. */
  held: ReadonlySet<string>
  /** The items that are switched on. */
  on: ReadonlySet<string>
}

export type Tick = 'all' | 'some' | 'none'

const keyOf = (itemId: string, userId: string): string => `${itemId}|${userId}`

function toAssignment(key: string): Assignment {
  const cut = key.indexOf('|')
  return { itemId: key.slice(0, cut), userId: key.slice(cut + 1) }
}

function withKeys(set: ReadonlySet<string>, keys: readonly string[], isIn: boolean): ReadonlySet<string> {
  if (isIn) return new Set([...set, ...keys])
  const gone = new Set(keys)
  return new Set([...set].filter((key) => !gone.has(key)))
}

/** The ticks as they are saved. In a project that was never divided, everyone does everything. */
export function draftOf({ divided, assignments, items }: HeadWork, auditorIds: readonly string[]): WorkDraft {
  const pairs = divided ? assignments : items.flatMap(({ itemId }) => auditorIds.map((userId) => ({ itemId, userId })))
  return {
    held: new Set(pairs.map((a) => keyOf(a.itemId, a.userId))),
    on: new Set(items.filter((i) => i.on).map((i) => i.itemId)),
  }
}

export const holds = (draft: WorkDraft, itemId: string, userId: string): boolean => draft.held.has(keyOf(itemId, userId))

export function tickOf(itemIds: readonly string[], isTicked: (itemId: string) => boolean): Tick {
  const ticked = itemIds.filter(isTicked).length
  if (ticked === 0) return 'none'
  return ticked === itemIds.length ? 'all' : 'some'
}

export const setItem = (draft: WorkDraft, itemId: string, userId: string, checked: boolean): WorkDraft => ({ ...draft, held: withKeys(draft.held, [keyOf(itemId, userId)], checked) })

/** Sets an auditor on every one of these items that is on. */
export const setSection = (draft: WorkDraft, items: readonly WorkItem[], userId: string, checked: boolean): WorkDraft => ({
  ...draft,
  held: withKeys(draft.held, items.filter((i) => draft.on.has(i.itemId)).map((i) => keyOf(i.itemId, userId)), checked),
})

export const setItemOn = (draft: WorkDraft, itemId: string, on: boolean): WorkDraft => setItemsOn(draft, [itemId], on)

export const setItemsOn = (draft: WorkDraft, itemIds: readonly string[], on: boolean): WorkDraft => ({ ...draft, on: withKeys(draft.on, itemIds, on) })

const isSame = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((key) => b.has(key))

export const isChanged = (saved: WorkDraft, draft: WorkDraft): boolean => !isSame(saved.held, draft.held) || !isSame(saved.on, draft.on)

function rebaseSet(mine: ReadonlySet<string>, before: ReadonlySet<string>, now: ReadonlySet<string>): ReadonlySet<string> {
  const added = [...mine].filter((key) => !before.has(key))
  const taken = [...before].filter((key) => !mine.has(key))
  return withKeys(withKeys(now, added, true), taken, false)
}

/** The changes made to `before`, made to `now` instead. */
export const rebase = (mine: WorkDraft, before: WorkDraft, now: WorkDraft): WorkDraft => ({
  held: rebaseSet(mine.held, before.held, now.held),
  on: rebaseSet(mine.on, before.on, now.on),
})

/** What to send: everyone's items, without people who are not on the project, and the items switched on or off. */
export function changeOf({ revision, items }: HeadWork, draft: WorkDraft, auditorIds: readonly string[]): WorkChange {
  const known = new Set(items.map((i) => i.itemId))
  const present = new Set(auditorIds)
  return {
    revision,
    assignments: [...draft.held].map(toAssignment).filter((a) => known.has(a.itemId) && present.has(a.userId)),
    off: items.filter((i) => i.on && !draft.on.has(i.itemId)).map((i) => i.itemId),
    on: items.filter((i) => !i.on && draft.on.has(i.itemId)).map((i) => i.itemId),
  }
}
