import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 017 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/018_checklist_versions.sql', import.meta.url)), 'utf8')
const code = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')
const table = code.slice(code.indexOf('create table if not exists "Checklist_Version"'), code.indexOf(');', code.indexOf('create table if not exists "Checklist_Version"')))

describe('018_checklist_versions.sql', () => {
  it('makes the checklist versions table with every field', () => {
    expect(table).not.toBe('')
    for (const column of ['"id" uuid primary key', '"guidelineId" uuid not null', '"major" integer', '"minor" integer', '"items" jsonb not null', '"categories" jsonb not null',
      '"basedOnVersionId" uuid', '"basedOnVersionNo" integer', '"basedOnLabel" text', '"restoredFrom" uuid', '"createdBy" uuid', '"createdAt" timestamptz not null', '"updatedAt" timestamptz not null']) {
      expect(table).toContain(column)
    }
  })

  it('lets a saved number exist once per guideline, and a guideline have one draft', () => {
    expect(code).toMatch(/create unique index if not exists "idx_checklist_version_number" on "Checklist_Version"\("guidelineId", "major", "minor"\) where "major" is not null;/)
    expect(code).toMatch(/create unique index if not exists "idx_checklist_version_draft" on "Checklist_Version"\("guidelineId"\) where "major" is null;/)
    expect(table).toMatch(/check \(\("major" is null and "minor" is null\) or \("major" >= 1 and "minor" >= 0\)\)/)
  })

  it('deletes the versions with their guideline, and only unlinks them from a deleted PDF', () => {
    expect(table).toMatch(/"guidelineId" uuid not null references "Guideline"\("guidelineId"\) on delete cascade/)
    expect(table).toMatch(/"basedOnVersionId" uuid references "Guideline_Version"\("id"\) on delete set null/)
    expect(table).toMatch(/"restoredFrom" uuid references "Checklist_Version"\("id"\) on delete set null/)
    expect(code).toMatch(/alter table "Checklist_Version" enable row level security;/)
  })

  it('records on a project copy which version it copied, cleared if that version goes', () => {
    expect(code).toMatch(/alter table "Guideline" add column if not exists "checklistVersionId" uuid references "Checklist_Version"\("id"\) on delete set null;/)
  })

  it('saves v1.0 only for library guidelines with questions and no saved version yet', () => {
    const backfill = code.slice(code.indexOf('insert into "Checklist_Version"'))
    expect(backfill).toMatch(/1, 0/)
    expect(backfill).toMatch(/g\."projectId" is null/)
    expect(backfill).toMatch(/not exists \(select 1 from "Checklist_Version" v where v\."guidelineId" = g\."guidelineId" and v\."major" is not null\)/)
    expect(backfill).toMatch(/having count\(i\."itemId"\) > 0/)
  })

  it('links only the project copies that are not linked yet', () => {
    expect(code).toMatch(/update "Guideline" c set "checklistVersionId" = v\."id"/)
    expect(code).toMatch(/c\."checklistVersionId" is null/)
    expect(code).toMatch(/v\."major" = 1 and v\."minor" = 0/)
  })

  it('deletes, drops or empties nothing', () => {
    expect(code).not.toMatch(/\bdrop\b|delete from|truncate|grant/i)
  })
})
