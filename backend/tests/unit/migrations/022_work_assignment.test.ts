import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 022 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/022_work_assignment.sql', import.meta.url)), 'utf8')
const code = sql.split(/\r?\n/).map((line) => line.replace(/--.*$/, '')).join('\n')
const body = code.slice(code.indexOf('$$'), code.lastIndexOf('$$'))
const SIGNATURE = 'uuid, uuid, integer, jsonb, uuid[], uuid[], uuid[], uuid[]'

describe('022_work_assignment.sql', () => {
  it('only adds, and can run twice', () => {
    expect(code).not.toMatch(/\bdrop\b|\btruncate\b|alter column|rename/i)
    expect(code.match(/create table/gi)).toHaveLength(2)
    expect(code.match(/create table if not exists/gi)).toHaveLength(2)
    expect(code.match(/add column(?! if not exists)/gi)).toBeNull()
    expect(code.match(/create index(?! if not exists)/gi)).toBeNull()
    expect(code).toMatch(/create or replace function save_work/)
  })

  it('leaves every existing project undivided and every final answer settled', () => {
    expect(code).toMatch(/"workDivided" boolean not null default false/)
    expect(code).toMatch(/"workRevision" integer not null default 0/)
    expect(code).toMatch(/"lookAgain" boolean not null default false/)
    const outside = code.replace(body, '')
    expect(outside).not.toMatch(/^\s*(update|delete|insert)\b/im)
  })

  it.each(['Item_Assignment', 'Auditor_Submission'])('lets only the server reach %s', (table) => {
    expect(code).toContain(`alter table "${table}" enable row level security;`)
    expect(code).not.toMatch(/create policy/i)
  })

  it('lets only the server call the function', () => {
    expect(code).toContain(`revoke all on function save_work(${SIGNATURE}) from public, anon, authenticated;`)
  })

  it('removes the rows of a deleted project, item or person', () => {
    expect(code.match(/references "Audit_Project"\("projectId"\) on delete cascade/g)).toHaveLength(2)
    expect(code).toMatch(/references "Checklist_Item"\("itemId"\) on delete cascade/)
    expect(code.match(/"userId" uuid not null references "User"\("userId"\) on delete cascade/g)).toHaveLength(2)
  })

  it('locks the project before it checks anything, and checks everything before it writes', () => {
    const lock = body.indexOf('for update')
    const checks = ['WORK_LOCKED', 'WORK_CHANGED', 'WORK_UNKNOWN_ITEM', 'WORK_UNKNOWN_AUDITOR'].map((name) => body.indexOf(name))
    expect(lock).toBeGreaterThan(-1)
    checks.forEach((at) => expect(at).toBeGreaterThan(lock))
    expect(body.search(/^\s*(update|delete from|insert into)\b/im)).toBeGreaterThan(Math.max(...checks))
  })
})
