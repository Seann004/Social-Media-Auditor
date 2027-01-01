import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 023 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/023_item_send_back.sql', import.meta.url)), 'utf8')
const code = sql.split(/\r?\n/).map((line) => line.replace(/--.*$/, '')).join('\n')

const KINDS = ['new_version', 'blocked', 'check_failed', 'possible_version', 'account_reconnect', 'audit_finished', 'questions_sent_back', 'flag_answered']

describe('023_item_send_back.sql', () => {
  it('adds one table, and can run twice', () => {
    expect(code.match(/create table/gi)).toHaveLength(1)
    expect(code).toMatch(/create table if not exists "Item_Send_Back"/)
    expect(code.match(/create (unique )?index(?! if not exists)/gi)).toBeNull()
    expect(code).not.toMatch(/\btruncate\b|alter column|rename|^\s*(update|delete|insert)\b/im)
    // The only thing dropped is the notice-kind check, which is put back at once.
    expect(code.match(/\bdrop\b/gi)).toHaveLength(1)
    expect(code).toMatch(/drop constraint if exists "Notification_kind_check"/)
  })

  it('keeps who it went to, who sent it, the note and when', () => {
    expect(code).toMatch(/"projectId" uuid not null references "Audit_Project"\("projectId"\) on delete cascade/)
    expect(code).toMatch(/"itemId" uuid not null references "Checklist_Item"\("itemId"\) on delete cascade/)
    expect(code).toMatch(/"userId" uuid not null references "User"\("userId"\) on delete cascade/)
    expect(code).toMatch(/"sentBy" uuid not null references "User"\("userId"\) on delete cascade/)
    expect(code).toMatch(/"sentAt" timestamptz not null default now\(\)/)
    expect(code).toMatch(/"answeredAt" timestamptz(?! not null)/)
  })

  it('takes a note of 1 to 1,000 characters', () => {
    expect(code).toMatch(/note text not null check \(char_length\(note\) between 1 and 1000\)/)
  })

  it("keeps one open send-back per question and auditor (removed again by 024)", () => {
    expect(code).toMatch(/create unique index if not exists "Item_Send_Back_open" on "Item_Send_Back" \("projectId", "itemId", "userId"\) where "answeredAt" is null;/)
  })

  it('lets only the server reach it', () => {
    expect(code).toContain('alter table "Item_Send_Back" enable row level security;')
    expect(code).not.toMatch(/create policy/i)
  })

  it('keeps every notice kind and adds the two new ones', () => {
    const check = code.match(/check \("kind" in \(([^)]*)\)\)/)
    expect(check).not.toBeNull()
    const kinds = check![1].split(',').map((k) => k.trim().replace(/'/g, ''))
    expect(kinds).toEqual(KINDS)
  })

  it('lets the API see the table at once', () => {
    expect(code).toMatch(/notify pgrst, 'reload schema';/)
  })
})
