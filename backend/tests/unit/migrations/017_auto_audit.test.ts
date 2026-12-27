import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 017 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/017_auto_audit.sql', import.meta.url)), 'utf8')
const code = sql.split(/\r?\n/).filter((line) => !line.trim().startsWith('--')).join('\n')
/** One statement per entry, its spaces made single. */
const statements = code.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean)

/** What follows `add column if not exists "<name>"` on this table, or undefined when the file doesn't add it. */
function column(table: string, name: string): string | undefined {
  const start = `alter table "${table}" add column if not exists "${name}" `
  return statements.find((s) => s.startsWith(start))?.slice(start.length)
}

describe('017_auto_audit.sql', () => {
  it('stores whether a test account is connected; one that exists starts as not connected', () => {
    expect(column('Evidence_Test_Account', 'connection')).toBe(
      `text not null default 'not_connected' check ("connection" in ('not_connected', 'connected', 'needs_reconnect'))`,
    )
    expect(column('Evidence_Test_Account', 'connectionNote')).toBe('text')
    expect(column('Evidence_Test_Account', 'connectionCheckedAt')).toBe('timestamptz')
    expect(column('Evidence_Test_Account', 'passwordTriedAt')).toBe('timestamptz')
  })

  it('links a project to the one holding its accounts, and only the link goes when that project is deleted', () => {
    expect(column('Evidence_App_Source', 'sharedFromProjectId')).toBe('uuid references "Audit_Project"("projectId") on delete set null')
  })

  it('gives a run its kind, its server and what a long job needs to carry on', () => {
    expect(column('Evidence_Run', 'kind')).toBe(`text not null default 'check' check ("kind" in ('check', 'collect', 'audit'))`)
    expect(column('Evidence_Run', 'server')).toBe('text')
    expect(column('Evidence_Run', 'lastSeenAt')).toBe('timestamptz')
    expect(column('Evidence_Run', 'resumeAfter')).toBe('timestamptz')
    expect(column('Evidence_Run', 'stopRequestedAt')).toBe('timestamptz')
    expect(column('Evidence_Run', 'stopRequestedBy')).toBe('uuid references "User"("userId") on delete set null')
    expect(column('Evidence_Run', 'jobState')).toBe('jsonb')
  })

  it('lets a step, and a change, belong to no checklist item', () => {
    expect(statements).toContain('alter table "Evidence_App_Step" alter column "itemId" drop not null')
    expect(statements).toContain('alter table "Evidence_App_Change" alter column "itemId" drop not null')
  })

  it('allows answers filled in by the AI, beside the origins there are', () => {
    expect(statements).toContain(
      `alter table "AI_Suggestion_Decision" add constraint "AI_Suggestion_Decision_origin_check" check ("origin" in ('card', 'answer_button', 'auto_match', 'auto_fill'))`,
    )
  })

  it('allows the two new notices, beside those there are', () => {
    expect(statements).toContain(
      `alter table "Notification" add constraint "Notification_kind_check" check ("kind" in ('new_version', 'blocked', 'check_failed', 'possible_version', 'account_reconnect', 'audit_finished'))`,
    )
  })

  it('may be run twice: every column is added only when missing, every rule is dropped before it is added again', () => {
    const added = statements.filter((s) => s.includes(' add column '))
    expect(added.length).toBeGreaterThan(0)
    expect(added.filter((s) => !s.includes(' add column if not exists '))).toEqual([])

    const rules = statements.flatMap((s, at) => {
      const name = s.match(/ add constraint ("[^"]+")/)?.[1]
      return name ? [{ name, at }] : []
    })
    expect(rules).toHaveLength(2)
    for (const { name, at } of rules) {
      expect(statements.slice(0, at).some((s) => s.endsWith(`drop constraint if exists ${name}`))).toBe(true)
    }
  })

  it('deletes no table, column or row, and gives nobody new access', () => {
    expect(code).not.toMatch(/drop\s+(table|column|policy)|delete\s+from|truncate|disable\s+row|\bgrant\b/i)
  })

  it('ends by letting the API see the new columns at once', () => {
    expect(statements.at(-1)).toBe(`notify pgrst, 'reload schema'`)
  })
})
