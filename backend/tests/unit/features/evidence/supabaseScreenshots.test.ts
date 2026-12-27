import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { createSupabaseScreenshotStore } from '../../../../src/features/evidence/supabaseRepository.js'

const storeWith = (reply: { data: Blob | null; error: { message: string } | null }) =>
  createSupabaseScreenshotStore({ storage: { from: () => ({ download: async () => reply }) } } as unknown as SupabaseClient)

describe('a stored picture', () => {
  it('is read back byte for byte', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0, 1])
    expect(await storeWith({ data: new Blob([jpeg]), error: null }).download('p/r/a.jpg')).toEqual(jpeg)
  })
  it('that is missing is an error that names it', async () => {
    await expect(storeWith({ data: null, error: { message: 'not found' } }).download('p/r/a.jpg')).rejects.toThrow('download p/r/a.jpg: not found')
  })
})
