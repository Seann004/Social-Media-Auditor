import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 015 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/015_item_evidence_source.sql', import.meta.url)), 'utf8')
const code = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')

describe('015_item_evidence_source.sql', () => {
  it('adds the column only when it is missing', () => {
    expect(code).toMatch(/alter table "Checklist_Item" add column if not exists "evidenceSource" text;/)
  })

  it('allows only blank, product and documents', () => {
    expect(code).toMatch(/add constraint "Checklist_Item_evidenceSource_check" check \("evidenceSource" is null or "evidenceSource" in \('product', 'documents'\)\);/)
  })

  it('drops nothing but its own check, before adding it again', () => {
    const drops = [...code.matchAll(/drop [^;]*;/gi)].map((m) => m[0])
    expect(drops).toEqual(['drop constraint if exists "Checklist_Item_evidenceSource_check";'])
    expect(code.indexOf('drop constraint')).toBeLessThan(code.indexOf('add constraint'))
    expect(code).not.toMatch(/drop (table|column)|delete from|truncate|grant/i)
  })
})
