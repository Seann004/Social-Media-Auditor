import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 024 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/024_send_back_notes.sql', import.meta.url)), 'utf8')
const code = sql.split(/\r?\n/).map((line) => line.replace(/--.*$/, '')).join('\n')

describe('024_send_back_notes.sql', () => {
  it('removes the one-open-note rule, and can run twice', () => {
    expect(code).toMatch(/drop index if exists "Item_Send_Back_open";/)
    expect(code.match(/\bdrop\b/gi)).toHaveLength(1)
  })

  it('keeps finding the notes of a question fast', () => {
    expect(code).toMatch(/create index if not exists "Item_Send_Back_item" on "Item_Send_Back" \("projectId", "itemId"\);/)
    expect(code).not.toMatch(/create unique index/i)
  })

  it('changes no rows and no other table', () => {
    expect(code).not.toMatch(/\btruncate\b|alter table|create table|^\s*(update|delete|insert)\b/im)
  })

  it('lets the API see the change at once', () => {
    expect(code).toMatch(/notify pgrst, 'reload schema';/)
  })
})
