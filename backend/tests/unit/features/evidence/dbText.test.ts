import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { dbSafe } from '../../../../src/features/evidence/dbText.js'
import { createSupabaseRepository } from '../../../../src/features/evidence/supabaseRepository.js'
import { createSupabaseAppRepository } from '../../../../src/features/evidence/supabaseAppRepository.js'

const HALF_EMOJI = 'cut here \ud83d'
const WHOLE_EMOJI = 'kept \ud83d\ude00'

describe('dbSafe: text the database can read', () => {
  it('replaces half an emoji (a lone surrogate) with the replacement character', () => {
    expect(dbSafe(HALF_EMOJI)).toBe('cut here \ufffd')
    expect(dbSafe('\ude00 starts with the second half')).toBe('\ufffd starts with the second half')
  })

  it('keeps whole emoji and plain text exactly', () => {
    expect(dbSafe(WHOLE_EMOJI)).toBe(WHOLE_EMOJI)
    expect(dbSafe('plain text')).toBe('plain text')
  })

  it('removes NUL characters, which Postgres text cannot hold', () => {
    expect(dbSafe('a\u0000b')).toBe('ab')
  })

  it('cleans strings inside objects and arrays and leaves other values alone', () => {
    const at = new Date('2026-12-13T00:00:00Z')
    const input = { text: HALF_EMOJI, n: 3, ok: true, none: null, list: ['x\u0000', { deep: HALF_EMOJI }], at }
    expect(dbSafe(input)).toEqual({
      text: 'cut here \ufffd',
      n: 3,
      ok: true,
      none: null,
      list: ['x', { deep: 'cut here \ufffd' }],
      at,
    })
  })

  it('does not change what it was given', () => {
    const input = { text: HALF_EMOJI, list: [HALF_EMOJI] }
    dbSafe(input)
    expect(input).toEqual({ text: HALF_EMOJI, list: [HALF_EMOJI] })
  })
})

/** A fake client that records every insert body and answers with the row it was given. */
function recordingAdmin(): { admin: SupabaseClient; inserted: unknown[] } {
  const inserted: unknown[] = []
  const chain = (data: unknown): any => {
    const result = { data, error: null }
    const proxy: any = new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === 'then') return (res: (v: unknown) => unknown) => Promise.resolve(result).then(res)
        return () => proxy
      },
    })
    return proxy
  }
  const admin = {
    from: () => ({
      insert: (body: unknown) => {
        inserted.push(body)
        return chain(body)
      },
    }),
  } as unknown as SupabaseClient
  return { admin, inserted }
}

describe('database saves clean their text first', () => {
  it('a page whose text was cut inside an emoji is saved with readable text', async () => {
    const { admin, inserted } = recordingAdmin()
    await createSupabaseRepository(admin).addPage('run-1', {
      url: 'https://app.test/',
      finalUrl: 'https://app.test/',
      httpStatus: 200,
      title: HALF_EMOJI,
      text: HALF_EMOJI,
    } as never)
    expect(JSON.stringify(inserted)).not.toMatch(/\\ud83d"/)
    expect((inserted[0] as { text: string }).text).toBe('cut here \ufffd')
    expect((inserted[0] as { title: string }).title).toBe('cut here \ufffd')
  })

  it('passages cut inside an emoji are saved with readable text', async () => {
    const { admin, inserted } = recordingAdmin()
    await createSupabaseRepository(admin).addPassages('page-1', [{ position: 0, kind: 'paragraph', text: HALF_EMOJI }] as never)
    expect((inserted[0] as Array<{ text: string }>)[0].text).toBe('cut here \ufffd')
  })

  it('an app step whose note was cut inside an emoji is saved with readable text', async () => {
    const { admin, inserted } = recordingAdmin()
    await createSupabaseAppRepository(admin)
      .addStep({ runId: 'run-1', itemId: 'item-1', position: 0, detail: HALF_EMOJI } as never)
      .catch(() => undefined)
    expect((inserted[0] as { detail: string }).detail).toBe('cut here \ufffd')
  })
})
