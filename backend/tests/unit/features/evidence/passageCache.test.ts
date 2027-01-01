import { describe, expect, it, vi } from 'vitest'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import { withPassageCache } from '../../../../src/features/evidence/passageCache.js'
import type { EvidenceRepository } from '../../../../src/features/evidence/repository.js'

/** An audit reads the same saved pages for item after item: each is read from the database once. */
async function worldWith(pages: number) {
  const repo = createMemoryRepository()
  const run = await repo.createRun({ projectId: 'project-1', startedBy: null, scope: 'all' })
  const ids: string[] = []
  for (let i = 0; i < pages; i++) {
    const page = await repo.addPage(run.id, {
      url: `https://app.test/${i}`, finalUrl: null, httpStatus: 200, accessStatus: 'ok', accessDetail: null, title: null, text: null, accessibilitySnapshot: null, screenshotPath: null, contentHash: null,
    })
    await repo.addPassages(page.id, [{ position: 1, kind: 'text', text: `Second of ${i}` }, { position: 0, kind: 'text', text: `First of ${i}` }])
    ids.push(page.id)
  }
  const asked: string[][] = []
  const list = repo.listPassagesOfPages.bind(repo)
  const spy = vi.spyOn(repo, 'listPassagesOfPages').mockImplementation(async (pageIds) => {
    asked.push([...pageIds])
    return list(pageIds)
  })
  return { repo, ids, asked, list, spy }
}

describe('the text of saved pages', () => {
  it('is read once per page, however often it is asked for', async () => {
    const { repo, ids, asked } = await worldWith(3)
    const cached = withPassageCache(repo)
    await cached.listPassagesOfPages([ids[0], ids[1]])
    await cached.listPassagesOfPages([ids[1], ids[2]])
    await cached.listPassagesOfPages(ids)
    expect(asked).toEqual([[ids[0], ids[1]], [ids[2]]])
  })

  it('is read once also when two ask at the same moment', async () => {
    const { repo, ids, asked } = await worldWith(2)
    const cached = withPassageCache(repo)
    await Promise.all([cached.listPassagesOfPages(ids), cached.listPassagesOfPages(ids)])
    expect(asked).toEqual([ids])
  })

  it('comes in the same order as without the cache, and nothing for a page without text', async () => {
    const { repo, ids, list } = await worldWith(3)
    const cached = withPassageCache(repo)
    await cached.listPassagesOfPages([ids[2]])
    const order = [ids[2], ids[0], 'unknown', ids[1], ids[0]]
    expect(await cached.listPassagesOfPages(order)).toEqual(await list(order))
    expect(await cached.listPassagesOfPages([])).toEqual([])
  })

  it('is asked for in groups of 50 pages: a longer list makes an address too long for the database', async () => {
    const { repo, ids, asked } = await worldWith(120)
    expect(await withPassageCache(repo).listPassagesOfPages(ids)).toHaveLength(240)
    expect(asked.map((group) => group.length)).toEqual([50, 50, 20])
  })

  it('is asked for again after a read that failed', async () => {
    const { repo, ids, spy } = await worldWith(1)
    spy.mockRejectedValueOnce(new Error('database down'))
    const cached = withPassageCache(repo)
    await expect(cached.listPassagesOfPages(ids)).rejects.toThrow('database down')
    expect(await cached.listPassagesOfPages(ids)).toHaveLength(2)
  })

  it('is the only thing that is kept: every other read and write goes to the store as it is at that moment', async () => {
    const { repo } = await worldWith(0)
    let isGone = false
    const changing = new Proxy<EvidenceRepository>(repo, {
      get: (target, name) => (isGone && name === 'getRun' ? async () => null : Reflect.get(target, name)),
    })
    const cached = withPassageCache(changing)
    const run = await cached.createRun({ projectId: 'project-1', startedBy: null, scope: 'all' })
    expect(await cached.getRun(run.id)).not.toBeNull()
    isGone = true
    expect(await cached.getRun(run.id)).toBeNull()
  })
})

describe('the controls of saved pages', () => {
  it('are read once per page, also of a page without any', async () => {
    const { repo, ids } = await worldWith(2)
    const spy = vi.spyOn(repo, 'getPageOutlines').mockImplementation(async (pageIds) => (pageIds.includes(ids[0] as string) ? { [ids[0] as string]: 'e1 link "Home"' } : {}))
    const cached = withPassageCache(repo)
    expect(await cached.getPageOutlines(ids)).toEqual({ [ids[0] as string]: 'e1 link "Home"' })
    expect(await cached.getPageOutlines(ids)).toEqual({ [ids[0] as string]: 'e1 link "Home"' })
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
