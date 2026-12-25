import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 016 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/016_guideline_possible_version.sql', import.meta.url)), 'utf8')
const code = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')

describe('016_guideline_possible_version.sql', () => {
  it('adds the possible new version to a tracked website, only when it is missing', () => {
    expect(code).toMatch(/alter table "Guideline_Source" add column if not exists "possible" jsonb;/)
  })

  it('allows the new notice kind beside the old ones', () => {
    expect(code).toMatch(/add constraint "Notification_kind_check" check \("kind" in \('new_version', 'blocked', 'check_failed', 'possible_version'\)\);/)
  })

  it('drops nothing but the notice kind check, before adding it again', () => {
    const drops = [...code.matchAll(/drop [^;]*;/gi)].map((m) => m[0])
    expect(drops).toEqual(['drop constraint if exists "Notification_kind_check";'])
    expect(code.indexOf('drop constraint')).toBeLessThan(code.indexOf('add constraint'))
    expect(code).not.toMatch(/drop (table|column)|delete from|truncate|grant/i)
  })
})
