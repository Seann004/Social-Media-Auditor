import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 019 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/019_found_pdfs_and_checklist_updates.sql', import.meta.url)), 'utf8')
const code = sql.split(/\r?\n/).map((line) => line.replace(/--.*$/, '')).join('\n')

describe('019_found_pdfs_and_checklist_updates.sql', () => {
  it('only adds two tables and their indexes, so the old server keeps working', () => {
    const statements = code.split(';').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean)
    expect(statements.filter((s) => s.startsWith('create table')).map((s) => /"(\w+)"/.exec(s)?.[1])).toEqual(['Guideline_Found_Pdf', 'Checklist_Update'])
    expect(statements.every((s) => /^(create table if not exists|create (unique )?index if not exists|alter table "(Guideline_Found_Pdf|Checklist_Update)" enable row level security|notify pgrst)/.test(s))).toBe(true)
    expect(code).not.toMatch(/\bdrop\b|\btruncate\b|\bgrant\b|\bcreate policy\b|\bdelete from\b/i)
  })

  it('lists a PDF once for each guideline', () => {
    expect(code).toMatch(/unique \("guidelineId", "url"\)/)
  })

  it('lets the database itself allow one open update for each guideline', () => {
    expect(code).toMatch(/create unique index if not exists "\w+" on "Checklist_Update"\("guidelineId"\) where "status" in \('running', 'review'\);/)
  })

  it('keeps an update and its reasons when one of its PDFs is deleted', () => {
    expect(code.match(/references "Guideline_Version"\("id"\) on delete set null/g)).toHaveLength(2)
  })

  it('keeps both tables closed to everyone but the server', () => {
    expect(code.match(/enable row level security/g)).toHaveLength(2)
  })
})
