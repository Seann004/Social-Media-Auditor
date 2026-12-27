import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 020 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/020_item_place.sql', import.meta.url)), 'utf8')
const code = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')
const statements = code.split(';').map((s) => s.trim()).filter((s) => s !== '')

describe('020_item_place.sql', () => {
  it('adds one table and closes it to everybody but the backend, and nothing else', () => {
    expect(statements).toHaveLength(2)
    expect(statements[0]).toMatch(/^create table if not exists "Item_Place"/)
    expect(statements[0]).toMatch(/"textHash" text primary key/)
    expect(statements[0]).toMatch(/"place" jsonb not null/)
    expect(statements[1]).toBe('alter table "Item_Place" enable row level security')
  })

  it('can run twice, and deletes, drops or empties nothing', () => {
    expect(code).not.toMatch(/\bdrop\b|delete from|truncate|grant|policy|update /i)
  })
})
