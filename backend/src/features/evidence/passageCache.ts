/**
 * A store that reads the text of each saved page once. An audit judges item after item from the same pages, and a page never
 * changes once it is stored.
 */
import type { EvidenceRepository } from './repository.js'
import type { Passage } from './types.js'

/** How many pages one read asks for: their ids go into its address, and a database refuses an address that is too long. */
const PAGES_PER_READ = 50

type PageTexts = Promise<readonly Passage[]>

export function withPassageCache(repo: EvidenceRepository): EvidenceRepository {
  let known: ReadonlyMap<string, PageTexts> = new Map()

  /** Each page keeps its own promise, so that whoever asks for it meanwhile waits for this read. */
  const read = (ids: readonly string[]): void => {
    const reading = repo.listPassagesOfPages([...ids])
    known = new Map([...known, ...ids.map((id): [string, PageTexts] => [id, reading.then((found) => found.filter((p) => p.pageId === id))])])
    reading.catch(() => {
      // Whoever asked is told. The next one to ask reads it again.
      known = new Map([...known].filter(([id]) => !ids.includes(id)))
    })
  }

  const listPassagesOfPages = async (pageIds: string[]): Promise<Passage[]> => {
    const wanted = [...new Set(pageIds)]
    const missing = wanted.filter((id) => !known.has(id))
    for (let from = 0; from < missing.length; from += PAGES_PER_READ) read(missing.slice(from, from + PAGES_PER_READ))
    return (await Promise.all(wanted.map((id) => known.get(id) ?? []))).flat()
  }

  // A stand-in and not a copy, so that everything else goes to the store as it is at that moment.
  return new Proxy(repo, { get: (target, name) => (name === 'listPassagesOfPages' ? listPassagesOfPages : Reflect.get(target, name)) })
}
