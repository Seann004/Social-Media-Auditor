import { describe, it, expect, vi, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SUPABASE_NETWORK_RETRY_DELAYS_MS, SUPABASE_READ_PAGE_SIZE } from '../../../../src/features/evidence/config.js'
import type { EvidenceRepository } from '../../../../src/features/evidence/repository.js'
import { createSupabaseRepository, createSupabaseScreenshotStore } from '../../../../src/features/evidence/supabaseRepository.js'
import { cappedTable, newReads } from '../../../helpers/cappedTable.js'

type Row = Record<string, unknown>

/** Chainable stand-in for a query builder that resolves to a fixed result. */
function builder(result: unknown, log: string[], name: string): any {
  const proxy: any = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (res: (v: unknown) => unknown) => Promise.resolve(result).then(res)
      return (...args: unknown[]) => {
        log.push(`${name}.${String(prop)}(${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(',')})`)
        return proxy
      }
    },
  })
  return proxy
}

describe('supabase repository without a database', () => {
  it('deletes the suggestion and rethrows when the quote insert fails', async () => {
    const log: string[] = []
    const admin = {
      from(table: string) {
        if (table === 'AI_Suggestion') {
          return {
            insert: () => builder({ data: { id: 's1', runId: 'r', projectId: 'p', itemId: 'i', reason: '', confidence: 'low', flags: [] }, error: null }, log, 'insert'),
            delete: () => builder({ error: null }, log, 'delete'),
          }
        }
        return { insert: () => builder({ data: null, error: { message: 'boom' } }, log, 'quoteInsert') }
      },
    } as unknown as SupabaseClient
    const repo = createSupabaseRepository(admin)

    await expect(
      repo.addSuggestion({
        runId: 'r',
        projectId: 'p',
        itemId: 'i',
        suggestedResult: null,
        reason: '',
        confidence: 'low',
        flags: [],
        passageIdsSent: [],
        quotes: [{ passageId: null, pageId: null, quoteText: 'q', verified: false, highlightScreenshotPath: null }],
      }),
    ).rejects.toThrow(/addSuggestion quotes: boom/)
    expect(log).toContain('delete.eq(id,s1)')
  })

  it('names the operation in database errors', async () => {
    const admin = {
      from: () => builder({ data: null, error: { message: 'down' } }, [], 'x'),
    } as unknown as SupabaseClient
    await expect(createSupabaseRepository(admin).getRun('r')).rejects.toThrow('getRun: down')
  })

  it('removeProject walks nested folders and removes every file', async () => {
    const tree: Record<string, { name: string; id: string | null }[]> = {
      p1: [{ name: 'run1', id: null }, { name: 'top.jpg', id: 'a' }],
      'p1/run1': [{ name: 'deep', id: null }, { name: 'one.jpg', id: 'b' }],
      'p1/run1/deep': [{ name: 'two.jpg', id: 'c' }],
    }
    const removed: string[] = []
    const admin = {
      storage: {
        from: () => ({
          list: async (prefix: string) => ({ data: tree[prefix] ?? [], error: null }),
          remove: async (paths: string[]) => {
            removed.push(...paths)
            return { error: null }
          },
        }),
      },
    } as unknown as SupabaseClient

    await createSupabaseScreenshotStore(admin).removeProject('p1')
    expect(removed.sort()).toEqual(['p1/run1/deep/two.jpg', 'p1/run1/one.jpg', 'p1/top.jpg'])
  })

  it('stores the passage ids sent with the suggestion, and reads them back', async () => {
    const inserted: Record<string, unknown>[] = []
    const row = { id: 's1', runId: 'r', projectId: 'p', itemId: 'i', reason: '', confidence: 'low', flags: [], passageIdsSent: ['a', 'b'] }
    const admin = {
      from: () => ({
        insert: (value: Record<string, unknown>) => {
          inserted.push(value)
          return builder({ data: row, error: null }, [], 'insert')
        },
      }),
    } as unknown as SupabaseClient

    const saved = await createSupabaseRepository(admin).addSuggestion({
      runId: 'r',
      projectId: 'p',
      itemId: 'i',
      suggestedResult: null,
      reason: '',
      confidence: 'low',
      flags: [],
      passageIdsSent: ['a', 'b'],
      quotes: [],
    })

    expect(inserted[0].passageIdsSent).toEqual(['a', 'b'])
    expect(saved.passageIdsSent).toEqual(['a', 'b'])
  })

  describe('a network failure while saving a suggestion', () => {
    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })
    const fetchFailed = { data: null, error: { message: 'TypeError: fetch failed', details: '', hint: '', code: '' }, status: 0 }
    const input = {
      runId: 'r', projectId: 'p', itemId: 'i', suggestedResult: null, reason: '', confidence: 'low' as const,
      flags: [], passageIdsSent: [], quotes: [],
    }

    it('retries the insert with the same id and saves once', async () => {
      vi.useFakeTimers()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const inserted: Record<string, unknown>[] = []
      const admin = {
        from: () => ({
          insert: (value: Record<string, unknown>) => {
            inserted.push(value)
            const result = inserted.length === 1 ? fetchFailed : { data: { ...value }, error: null, status: 201 }
            return builder(result, [], 'insert')
          },
        }),
      } as unknown as SupabaseClient
      const p = createSupabaseRepository(admin).addSuggestion(input)
      await vi.advanceTimersByTimeAsync(SUPABASE_NETWORK_RETRY_DELAYS_MS[0])
      const saved = await p
      expect(inserted).toHaveLength(2)
      expect(typeof inserted[0].id).toBe('string')
      expect(inserted[1].id).toBe(inserted[0].id)
      expect(saved.id).toBe(inserted[0].id)
    })

    it('does not retry an error Postgres returned', async () => {
      let tries = 0
      const admin = {
        from: () => ({
          insert: () => {
            tries++
            return builder({ data: null, error: { message: 'violates check constraint', code: '23514' }, status: 400 }, [], 'insert')
          },
        }),
      } as unknown as SupabaseClient
      await expect(createSupabaseRepository(admin).addSuggestion(input)).rejects.toThrow(/addSuggestion: violates check constraint/)
      expect(tries).toBe(1)
    })
  })

  describe('an id that is not a uuid', () => {
    const castError = { message: 'invalid input syntax for type uuid: "abc"', code: '22P02' }
    const downError = { message: 'down', code: '08006' }
    const repoWith = (error: unknown) =>
      createSupabaseRepository({ from: () => builder({ data: null, error }, [], 'x') } as unknown as SupabaseClient)

    it.each(['getRun', 'getPage', 'getSuggestion', 'getQuote'] as const)('%s treats a cast error as no row', async (method) => {
      expect(await repoWith(castError)[method]('abc')).toBeNull()
    })

    it.each(['getRun', 'getPage', 'getSuggestion', 'getQuote'] as const)('%s still throws on any other error', async (method) => {
      await expect(repoWith(downError)[method]('abc')).rejects.toThrow(/down/)
    })
  })

  describe('runs that save screens', () => {
    const readWith = async (read: (repo: EvidenceRepository) => Promise<unknown>): Promise<string[]> => {
      const log: string[] = []
      await read(createSupabaseRepository({ from: () => builder({ data: null, count: 0, error: null }, log, 'q') } as unknown as SupabaseClient))
      return log
    }
    const lookups: [string, (repo: EvidenceRepository) => Promise<unknown>][] = [
      ['latestRun', (repo) => repo.latestRun('p')],
      ['latestResultRun', (repo) => repo.latestResultRun('p')],
      ['latestResultRunOfSource', (repo) => repo.latestResultRunOfSource('p', 'app')],
      ['activeRun', (repo) => repo.activeRun('p')],
      ['countRunsSince', (repo) => repo.countRunsSince('p', '2026-01-01T00:00:00.000Z')],
    ]

    it.each(lookups)('%s leaves them out', async (_name, read) => {
      expect(await readWith(read)).toContain('q.neq(kind,collect)')
    })

    it('listCollectRuns asks for them only, the newest first', async () => {
      const log = await readWith((repo) => repo.listCollectRuns('p', 5))
      expect(log).toEqual(expect.arrayContaining(['q.eq(projectId,p)', 'q.eq(kind,collect)', 'q.order(createdAt,{"ascending":false})', 'q.limit(5)']))
    })
  })

  it('listPageSummaries asks for the view columns only', async () => {
    const selected: string[] = []
    const admin = {
      from: () => ({
        select: (columns: string) => {
          selected.push(columns)
          return builder({ data: [], error: null }, [], 'x')
        },
      }),
    } as unknown as SupabaseClient
    await createSupabaseRepository(admin).listPageSummaries('r')
    expect(selected[0]).not.toMatch(/\*|text|accessibilitySnapshot|contentHash/)
    expect(selected[0]).toContain('screenshotPath')
  })

  it("getPageSummaries reads many pages in groups, since their ids go into the read's address", async () => {
    const asked: string[][] = []
    const admin = {
      from: () => ({
        select: () => ({
          in: async (_column: string, ids: string[]) => {
            asked.push(ids)
            return { data: ids.map((id) => ({ id })), error: null }
          },
        }),
      }),
    } as unknown as SupabaseClient
    const ids = Array.from({ length: 120 }, (_, i) => `p${i}`)
    const repo = createSupabaseRepository(admin)
    expect((await repo.getPageSummaries([...ids, 'p0'])).map((p) => p.id)).toEqual(ids)
    expect(asked.map((group) => group.length)).toEqual([50, 50, 20])
    expect(await repo.getPageSummaries([])).toEqual([])
    expect(asked).toHaveLength(3)
  })

  it('reads the quotes, the results and the runs of many suggestions in groups as well', async () => {
    const asked: Record<string, number[]> = {}
    const read = (table: string, columns: string) => {
      const name = `${table}: ${columns}`
      const group = (ids: string[]) => {
        asked[name] = [...(asked[name] ?? []), ids.length]
        const rows = ids.map((id) => (table === 'AI_Suggestion' ? { id, runId: `run of ${id}`, suggestedResult: 'yes' } : { id: `quote of ${id}`, suggestionId: id, quoteText: 't', verified: true }))
        const answer = { data: rows, error: null }
        return Object.assign(Promise.resolve(answer), { order: () => ({ range: async () => answer }) })
      }
      return { in: (_column: string, ids: string[]) => group(ids), eq: () => ({ order: async () => ({ data: suggestions, error: null }) }) }
    }
    const ids = Array.from({ length: 120 }, (_, i) => `s${i}`)
    const suggestions = ids.map((id) => ({ id, runId: 'r', projectId: 'p', itemId: `item of ${id}`, reason: '', confidence: 'low' }))
    const repo = createSupabaseRepository({ from: (table: string) => ({ select: (columns: string) => read(table, columns) }) } as unknown as SupabaseClient)

    const listed = await repo.listSuggestions('r')
    expect(listed.map((s) => s.quotes.map((q) => q.id))).toEqual(ids.map((id) => [`quote of ${id}`]))
    expect(Object.keys(await repo.getSuggestionSummaries(ids))).toHaveLength(120)
    expect((await repo.getSuggestionRunIds(ids)).s119).toBe('run of s119')
    expect(Object.values(asked)).toEqual([[50, 50, 20], [50, 50, 20], [50, 50, 20]])
  })

  it('stores where a copy came from, and null for a suggestion with no origin', async () => {
    const inserted: Record<string, unknown>[] = []
    const admin = {
      from: () => ({
        insert: (value: Record<string, unknown>) => {
          inserted.push(value)
          return builder({ data: { id: 's1', runId: 'r', projectId: 'p', itemId: 'i', reason: '', confidence: 'low', ...value }, error: null }, [], 'insert')
        },
      }),
    } as unknown as SupabaseClient
    const repo = createSupabaseRepository(admin)
    const input = { runId: 'r', projectId: 'p', itemId: 'i', suggestedResult: null, reason: '', confidence: 'low' as const, flags: [], passageIdsSent: [], quotes: [] }

    const fresh = await repo.addSuggestion(input)
    const copy = await repo.addSuggestion({ ...input, originSuggestionId: 'first' })

    expect(inserted.map((row) => row.originSuggestionId)).toEqual([null, 'first'])
    expect(fresh.originSuggestionId).toBeNull()
    expect(copy.originSuggestionId).toBe('first')
  })

  it('getSuggestionSummaries is one read of id, suggestedResult and originSuggestionId only', async () => {
    const selected: string[] = []
    let reads = 0
    const admin = {
      from: () => ({
        select: (columns: string) => {
          selected.push(columns)
          reads += 1
          return builder({ data: [{ id: 'a', suggestedResult: 'yes', originSuggestionId: 'o' }, { id: 'b', suggestedResult: null }], error: null }, [], 'x')
        },
      }),
    } as unknown as SupabaseClient
    expect(await createSupabaseRepository(admin).getSuggestionSummaries(['a', 'b'])).toEqual({
      a: { suggestedResult: 'yes', originSuggestionId: 'o' },
      b: { suggestedResult: null, originSuggestionId: null },
    })
    expect(reads).toBe(1)
    expect(selected[0].replace(/\s/g, '')).toBe('id,suggestedResult,originSuggestionId')
  })

  describe('reads past the row cap of PostgREST', () => {
    const decisions = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, itemId: `i${i}` }))

    it('listDecisions returns every decision, the newest included, in order', async () => {
      const reads = newReads()
      const rows = decisions(1_203)
      const repo = createSupabaseRepository({ from: () => cappedTable(rows, reads) } as unknown as SupabaseClient)

      const got = await repo.listDecisions('p')

      expect(got.map((d) => d.id)).toEqual(rows.map((r) => r.id))
      expect(reads.ranges[0]).toEqual([0, SUPABASE_READ_PAGE_SIZE - 1])
      expect(reads.orders).toContain('decidedAt')
      expect(reads.orders).toContain('id')
    })

    it('listPageSummaries returns every page of a run that saved many screens, in the order they were saved', async () => {
      const reads = newReads()
      const rows: Row[] = Array.from({ length: 1_250 }, (_, i) => ({ id: `p${i}`, url: `https://app.test/${i}` }))
      const repo = createSupabaseRepository({ from: () => cappedTable(rows, reads) } as unknown as SupabaseClient)
      expect((await repo.listPageSummaries('r')).map((p) => p.id)).toEqual(rows.map((r) => r.id))
      expect(reads.orders.slice(0, 2)).toEqual(['capturedAt', 'id'])
    })

    it('listDecisions stops when a full page turns out to be the last', async () => {
      const reads = newReads()
      const repo = createSupabaseRepository({ from: () => cappedTable(decisions(SUPABASE_READ_PAGE_SIZE), reads) } as unknown as SupabaseClient)
      expect(await repo.listDecisions('p')).toHaveLength(SUPABASE_READ_PAGE_SIZE)
      expect(reads.ranges).toHaveLength(2)
    })

    it('listDecisions names itself when a later page fails, rather than returning part of the list', async () => {
      const reads = newReads()
      const repo = createSupabaseRepository({ from: () => cappedTable(decisions(1_203), reads, 2) } as unknown as SupabaseClient)
      await expect(repo.listDecisions('p')).rejects.toThrow('listDecisions: down')
    })

    it('getSuggestionRunIds reads id and runId page by page, ordered by id, and nothing for no ids', async () => {
      const reads = newReads()
      const rows: Row[] = Array.from({ length: 1_203 }, (_, i) => ({ id: `s${String(i).padStart(4, '0')}`, runId: `r${i % 3}` }))
      const repo = createSupabaseRepository({ from: () => cappedTable(rows, reads) } as unknown as SupabaseClient)
      const got = await repo.getSuggestionRunIds(rows.map((r) => r.id as string))
      expect(Object.keys(got)).toHaveLength(1_203)
      expect(got.s0004).toBe('r1')
      expect(reads.orders).toEqual(expect.arrayContaining(['id']))
      expect(reads.ranges[0]).toEqual([0, SUPABASE_READ_PAGE_SIZE - 1])
      const none = newReads()
      expect(await createSupabaseRepository({ from: () => cappedTable(rows, none) } as unknown as SupabaseClient).getSuggestionRunIds([])).toEqual({})
      expect(none.ranges).toEqual([])
    })

    const quoteRows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `q${String(i).padStart(4, '0')}`, suggestionId: 's1', quoteText: 't', verified: true }))
    const suggestionRow = { id: 's1', runId: 'r', projectId: 'p', itemId: 'i', reason: '', confidence: 'low' }

    it('listSuggestions attaches every quote, ordered by id so the pictures are stable', async () => {
      const reads = newReads()
      const quotes = quoteRows(1_203)
      const repo = createSupabaseRepository({
        from: (table: string) => (table === 'AI_Suggestion' ? builder({ data: [suggestionRow], error: null }, [], 's') : cappedTable(quotes, reads)),
      } as unknown as SupabaseClient)

      const [found] = await repo.listSuggestions('r')

      expect(found.quotes.map((q) => q.id)).toEqual(quotes.map((q) => q.id))
      expect(reads.orders).toEqual(expect.arrayContaining(['id']))
    })

    it('getSuggestion orders its quotes by id as well', async () => {
      const reads = newReads()
      const repo = createSupabaseRepository({
        from: (table: string) => (table === 'AI_Suggestion' ? builder({ data: suggestionRow, error: null }, [], 's') : cappedTable(quoteRows(2), reads)),
      } as unknown as SupabaseClient)

      expect((await repo.getSuggestion('s1'))?.quotes).toHaveLength(2)
      expect(reads.orders).toContain('id')
    })

    it('addSuggestion returns its quotes in the order a read gives them', async () => {
      const inserted = [{ id: 'q2', quoteText: 'b', verified: false }, { id: 'q1', quoteText: 'a', verified: false }]
      const repo = createSupabaseRepository({
        from: (table: string) => ({
          insert: () => builder({ data: table === 'AI_Suggestion' ? suggestionRow : inserted, error: null }, [], 'insert'),
        }),
      } as unknown as SupabaseClient)
      const saved = await repo.addSuggestion({
        runId: 'r', projectId: 'p', itemId: 'i', suggestedResult: null, reason: '', confidence: 'low', flags: [], passageIdsSent: [],
        quotes: [{ passageId: null, pageId: null, quoteText: 'b', verified: false, highlightScreenshotPath: null }, { passageId: null, pageId: null, quoteText: 'a', verified: false, highlightScreenshotPath: null }],
      })
      expect(saved.quotes.map((q) => q.id)).toEqual(['q1', 'q2'])
    })
  })
})
