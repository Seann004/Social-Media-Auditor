/**
 * A store that reads the text and the controls of each saved page once. An audit judges item after item from the same pages, and
 * a page never changes once it is stored.
 */
import { SUPABASE_IDS_PER_READ } from './config.js'
import type { EvidenceRepository } from './repository.js'
import type { Passage } from './types.js'

/** Reads something of many pages, and keeps what it read. */
function readOnce<T>(readMany: (ids: string[]) => Promise<(id: string) => T>): (ids: readonly string[]) => Promise<(readonly [string, T])[]> {
  let known: ReadonlyMap<string, Promise<T>> = new Map()

  /** Each page keeps its own promise, so that whoever asks for it meanwhile waits for this read. */
  const read = (ids: readonly string[]): void => {
    const reading = readMany([...ids])
    known = new Map([...known, ...ids.map((id): [string, Promise<T>] => [id, reading.then((of) => of(id))])])
    reading.catch(() => {
      // Whoever asked is told. The next one to ask reads it again.
      known = new Map([...known].filter(([id]) => !ids.includes(id)))
    })
  }

  return async (pageIds) => {
    const wanted = [...new Set(pageIds)]
    const missing = wanted.filter((id) => !known.has(id))
    for (let from = 0; from < missing.length; from += SUPABASE_IDS_PER_READ) read(missing.slice(from, from + SUPABASE_IDS_PER_READ))
    return Promise.all(wanted.map(async (id) => [id, await (known.get(id) as Promise<T>)] as const))
  }
}

export function withPassageCache(repo: EvidenceRepository): EvidenceRepository {
  const textsOf = readOnce(async (ids) => {
    const found = await repo.listPassagesOfPages(ids)
    return (id): readonly Passage[] => found.filter((p) => p.pageId === id)
  })
  const outlinesOf = readOnce(async (ids) => {
    const found = await repo.getPageOutlines(ids)
    return (id): string | undefined => found[id]
  })
  const cached: Pick<EvidenceRepository, 'listPassagesOfPages' | 'getPageOutlines'> = {
    listPassagesOfPages: async (ids) => (await textsOf(ids)).flatMap(([, texts]) => [...texts]),
    getPageOutlines: async (ids) => Object.fromEntries((await outlinesOf(ids)).flatMap(([id, outline]) => (outline === undefined ? [] : [[id, outline]]))),
  }
  // A stand-in and not a copy, so that everything else goes to the store as it is at that moment.
  return new Proxy(repo, { get: (target, name) => (Object.hasOwn(cached, name) ? Reflect.get(cached, name) : Reflect.get(target, name)) })
}
