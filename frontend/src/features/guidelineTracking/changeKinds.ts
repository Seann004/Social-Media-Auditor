import type { Change } from './types'

/** The two tabs of the list: changes to what a rule asks, and changes to the wording only. */
export type Kind = 'rule' | 'wording'

/** One card in the list: a change, or the same edit made in several places. */
export type ListItem =
  | { kind: 'single'; change: Change }
  | { kind: 'repeat'; key: string; changes: readonly Change[] }

export interface KindList {
  /** Only in the rule tab: changes that neither the rules nor AI have judged yet. */
  unchecked: readonly ListItem[]
  items: readonly ListItem[]
  /** Every change of the tab, in the order the list shows them: the stepper goes through these. */
  steps: readonly Change[]
  count: number
}

export const isUnchecked = (change: Change): boolean => change.meaning === null

/** Not checked yet counts as a rule change: it may well be one, so it waits among the important ones. */
export const kindOf = (change: Change): Kind => (change.meaning?.direction === 'same' ? 'wording' : 'rule')

/** The same edit in two places or more is one item, the most places first; the rest stay in the order given. */
export function listItemsOf(changes: readonly Change[]): ListItem[] {
  const byKey = new Map<string, Change[]>()
  for (const change of changes) {
    // A server from before edit keys sends none: each change is then its own card.
    const key = change.editKey ?? null
    if (key !== null) byKey.set(key, [...(byKey.get(key) ?? []), change])
  }
  const repeats = [...byKey].filter(([, places]) => places.length > 1)
  const grouped = new Set(repeats.flatMap(([, places]) => places))
  return [
    // A stable sort keeps groups of the same size in the order they first appear.
    ...repeats.sort(([, a], [, b]) => b.length - a.length).map(([key, places]): ListItem => ({ kind: 'repeat', key, changes: places })),
    ...changes.filter((change) => !grouped.has(change)).map((change): ListItem => ({ kind: 'single', change })),
  ]
}

const changesOf = (items: readonly ListItem[]): Change[] => items.flatMap((item) => (item.kind === 'single' ? [item.change] : item.changes))

function kindList(unchecked: readonly Change[], checked: readonly Change[]): KindList {
  const [open, items] = [listItemsOf(unchecked), listItemsOf(checked)]
  const steps = [...changesOf(open), ...changesOf(items)]
  return { unchecked: open, items, steps, count: steps.length }
}

export function splitByKind(changes: readonly Change[]): Record<Kind, KindList> {
  const checked = changes.filter((change) => !isUnchecked(change))
  return {
    rule: kindList(changes.filter(isUnchecked), checked.filter((change) => kindOf(change) === 'rule')),
    wording: kindList([], checked.filter((change) => kindOf(change) === 'wording')),
  }
}

/** The tab to open with: rule changes, unless every change is wording only. */
export const firstKind = (split: Record<Kind, KindList>): Kind => (split.rule.count === 0 && split.wording.count > 0 ? 'wording' : 'rule')
