import { describe, expect, it } from 'vitest'
import { firstKind, isUnchecked, kindOf, listItemsOf, splitByKind, type ListItem } from '../../../../src/features/guidelineTracking/changeKinds'
import type { Change, Direction } from '../../../../src/features/guidelineTracking/types'
import { comparison } from './sample'

// From the sample: reworded is judged "different", added is not judged yet, removed is judged "looser".
const [reworded, added, removed] = comparison().changes
const judged = (direction: Direction) => ({ direction, reason: 'Why.', by: 'ai' as const })
const wording: Change = { ...reworded, id: 4, meaning: judged('same') }
const edit = (id: number, editKey: string | null, direction: Direction = 'same'): Change => ({ ...reworded, id, editKey, meaning: judged(direction) })

const ids = (changes: readonly Change[]) => changes.map((c) => c.id)
const itemIds = (items: readonly ListItem[]) => items.map((item) => (item.kind === 'single' ? item.change.id : ids(item.changes)))

describe('kindOf', () => {
  it('calls a change that changes a rule a rule change, and one that does not a wording change', () => {
    expect(kindOf({ ...reworded, meaning: judged('stricter') })).toBe('rule')
    expect(kindOf({ ...reworded, meaning: judged('looser') })).toBe('rule')
    expect(kindOf({ ...reworded, meaning: judged('different') })).toBe('rule')
    expect(kindOf(wording)).toBe('wording')
  })

  it('puts a change that is not checked yet with the rule changes', () => {
    expect(isUnchecked(added)).toBe(true)
    expect(isUnchecked(reworded)).toBe(false)
    expect(kindOf(added)).toBe('rule')
  })
})

describe('splitByKind', () => {
  it('lists the ones not checked yet first among the rule changes, and the wording changes apart', () => {
    const split = splitByKind([reworded, added, removed, wording])
    expect(itemIds(split.rule.unchecked)).toEqual([2])
    expect(itemIds(split.rule.items)).toEqual([1, 3])
    expect(itemIds(split.wording.items)).toEqual([4])
    expect(split.wording.unchecked).toEqual([])
    expect([split.rule.count, split.wording.count]).toEqual([3, 1])
  })

  it('steps through a tab in the order its list shows: not checked yet first, then the rest', () => {
    expect(ids(splitByKind([reworded, added, removed, wording]).rule.steps)).toEqual([2, 1, 3])
  })

  it('steps through the places of a group one by one, then on to the next card', () => {
    expect(ids(splitByKind([edit(1, 'k1'), edit(2, null), edit(3, 'k1')]).wording.steps)).toEqual([1, 3, 2])
  })

  it('does not put the same edit of the two kinds in one group', () => {
    const split = splitByKind([edit(1, 'k1', 'same'), edit(2, 'k1', 'stricter'), edit(3, 'k1', 'same')])
    expect(itemIds(split.wording.items)).toEqual([[1, 3]])
    expect(itemIds(split.rule.items)).toEqual([2])
  })
})

describe('listItemsOf', () => {
  it('makes one item of the same edit in many places, the biggest first, and keeps the rest in page order', () => {
    const items = listItemsOf([edit(1, 'k1'), edit(2, null), edit(3, 'k1'), edit(4, 'k2'), edit(5, 'k2'), edit(6, 'k2'), edit(7, 'k3')])
    expect(itemIds(items)).toEqual([[4, 5, 6], [1, 3], 2, 7])
    expect(items[0]).toMatchObject({ kind: 'repeat', key: 'k2' })
  })

  it('keeps each change its own card when an older server sends no key', () => {
    const unkeyed = [1, 2].map((id) => ({ ...edit(id, null), editKey: undefined }) as unknown as Change)
    expect(itemIds(listItemsOf(unkeyed))).toEqual([1, 2])
  })

  it('keeps groups of the same size in the order they first appear', () => {
    expect(itemIds(listItemsOf([edit(1, 'b'), edit(2, 'a'), edit(3, 'a'), edit(4, 'b')]))).toEqual([[1, 4], [2, 3]])
  })
})

describe('firstKind', () => {
  it('opens on rule changes, also when some are only not checked yet', () => {
    expect(firstKind(splitByKind([wording, reworded]))).toBe('rule')
    expect(firstKind(splitByKind([wording, added]))).toBe('rule')
  })

  it('opens on wording changes when no change touches a rule', () => {
    expect(firstKind(splitByKind([wording]))).toBe('wording')
  })

  it('opens on rule changes when there is nothing at all', () => {
    expect(firstKind(splitByKind([]))).toBe('rule')
  })
})
