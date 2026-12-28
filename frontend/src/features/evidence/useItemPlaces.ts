// Where each checklist item can be checked, and what it still needs: what the picker locks and why.
import { useEffect, useState } from 'react'
import { getItemPlaces } from './api'
import type { ItemPlaceView } from './types'

const NONE: ReadonlyMap<string, ItemPlaceView> = new Map()

/** The server's reply, checked: an entry of any other shape is left out, so its item stays free to pick. */
function readPlaces(reply: unknown): ReadonlyMap<string, ItemPlaceView> {
  const raw = typeof reply === 'object' && reply !== null ? (reply as { places?: unknown }).places : null
  if (typeof raw !== 'object' || raw === null) return NONE
  return new Map(
    Object.entries(raw).filter((entry): entry is [string, ItemPlaceView] => {
      const { group, lock, missing } = (entry[1] ?? {}) as Partial<ItemPlaceView>
      return typeof group === 'string' && (lock === null || typeof lock === 'string') && Array.isArray(missing) && missing.every((m) => typeof m === 'string')
    }),
  )
}

/**
 * The places by item id. An item that is not sorted yet has none. Asked for again when `mark` changes, which is
 * whatever decides what an item still needs. After a failure nothing is locked: the server refuses such an item anyway.
 */
export function useItemPlaces(projectId: string, { enabled, mark = '' }: { enabled: boolean; mark?: string }): ReadonlyMap<string, ItemPlaceView> {
  const [places, setPlaces] = useState(NONE)
  useEffect(() => {
    if (!enabled || projectId === '') return
    let alive = true
    getItemPlaces(projectId)
      .then((reply) => {
        if (alive) setPlaces(readPlaces(reply))
      })
      .catch(() => {
        if (alive) setPlaces(NONE)
      })
    return () => {
      alive = false
    }
  }, [projectId, enabled, mark])
  return places
}
