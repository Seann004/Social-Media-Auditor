import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 025 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/025_send_back_answer.sql', import.meta.url)), 'utf8')
const code = sql.split(/\r?\n/).map((line) => line.replace(/--.*$/, '')).join('\n')

describe('025_send_back_answer.sql', () => {
  it('adds one column for the answer a note was sent about, empty for older notes, and can run twice', () => {
    expect(code).toMatch(/alter table "Item_Send_Back" add column if not exists "answerWhenSent" text;/)
    expect(code).not.toMatch(/not null|default/i)
  })

  it('drops, changes and fills nothing', () => {
    expect(code).not.toMatch(/\bdrop\b|\btruncate\b|alter column|rename|^\s*(update|delete|insert)\b/im)
  })

  it('lets the API see the column at once', () => {
    expect(code).toMatch(/notify pgrst, 'reload schema';/)
  })
})
