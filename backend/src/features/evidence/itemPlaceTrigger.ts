import type { Request, RequestHandler } from 'express'
import type { ItemPlaces, PlaceItem } from './itemPlace.js'
import type { ItemPlaceRepository } from './itemPlaceRepository.js'
import { describeFailure } from './networkRetry.js'

const GUIDELINE_SAVED = /^\/api\/guidelines\/([^/]+)\/(?:checklist-draft\/save|checklist-versions\/[^/]+\/restore)\/?$/
const PROJECT_ITEM_ADDED = /^\/api\/projects\/[^/]+\/checklist\/items\/?$/
const ITEM_CHANGED = /^\/api\/checklist\/items\/([^/]+)\/?$/

const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)

type Store = Pick<ItemPlaceRepository, 'guidelineItems' | 'item'>

/** Reads the items a request saves, once it has saved them. Null for a request that saves none. */
function savedItems(req: Request, store: Store): (() => Promise<PlaceItem[]>) | null {
  const body = (req.body ?? {}) as Record<string, unknown>
  if (req.method === 'POST') {
    const guidelineId = /^\/api\/guidelines\/?$/.test(req.path) ? textOf((body.guideline as Record<string, unknown> | undefined)?.guidelineId) : GUIDELINE_SAVED.exec(req.path)?.[1]
    if (guidelineId) return () => store.guidelineItems(guidelineId)
    if (PROJECT_ITEM_ADDED.test(req.path)) return async () => [{ id: 'added', text: textOf(body.text) ?? '', name: textOf(body.itemName), helpText: textOf(body.helpText) }]
  }
  const itemId = req.method === 'PATCH' ? ITEM_CHANGED.exec(req.path)?.[1] : undefined
  if (!itemId) return null
  return async () => {
    const item = await store.item(itemId)
    return item === null ? [] : [item]
  }
}

/** Sorts the checklist items a request saved, after its answer was sent: saving never waits for it, or fails because of it. */
export function sortAfterSaving(store: Store, places: ItemPlaces): RequestHandler {
  return (req, res, next) => {
    const read = savedItems(req, store)
    if (read !== null) {
      res.on('finish', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) return
        read()
          .then((items) => places.sortMissing(items))
          .catch((err: unknown) => console.error(`[evidence] Item places: ${describeFailure(err)}; what was saved stays unsorted.`))
      })
    }
    next()
  }
}
