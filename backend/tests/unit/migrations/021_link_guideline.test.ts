import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Migration 021 is run by hand in the Supabase SQL editor; this reads it as text. */
const sql = readFileSync(fileURLToPath(new URL('../../../supabase/migrations/021_link_guideline.sql', import.meta.url)), 'utf8')
const code = sql.split(/\r?\n/).map((line) => line.replace(/--.*$/, '')).join('\n')
const body = code.slice(code.indexOf('$$'), code.lastIndexOf('$$'))

describe('021_link_guideline.sql', () => {
  it('only adds one function, so it can run twice and changes no table', () => {
    expect(code).toMatch(/create or replace function link_guideline\(p_from uuid, p_into uuid, p_duplicates jsonb, p_moves jsonb\)/)
    expect(code).not.toMatch(/create table|alter table|drop /i)
  })

  it('lets only the server call it', () => {
    expect(code).toMatch(/revoke all on function link_guideline\(uuid, uuid, jsonb, jsonb\) from public, anon, authenticated;/)
  })

  it.each([
    ['linking to itself', /if p_from = p_into then\s+raise exception/],
    ['a target outside the library', /not exists \(select 1 from "Guideline" where "guidelineId" = p_into and "projectId" is null\) then\s+raise exception/],
    ['questions of its own', /"Checklist_Item"[\s\S]*?"guidelineId" = p_from and c."projectId" is null\s+\) then\s+raise exception/],
    ['a project using it', /"originalGuidelineId" = p_from[\s\S]*?"projectId" is not null\) then\s+raise exception/],
    ['a checklist version or draft', /"Checklist_Version" where "guidelineId" = p_from\) then\s+raise exception/],
    ['an open AI update on either side', /"Checklist_Update" where "guidelineId" in \(p_from, p_into\) and "status" in \('running', 'review'\)\) then\s+raise exception/],
    ['a target that tracks a website', /"Guideline_Source" where "guidelineId" = p_into\) then\s+raise exception/],
  ])('checks again and stops on %s', (_what, rule) => {
    expect(body).toMatch(rule)
  })

  it('points what used a duplicate version at the kept one, then deletes the duplicate', () => {
    for (const [table, column] of [['Guideline_Check', 'versionId'], ['Checklist_Suggestion', 'versionId'], ['Checklist_Update', 'fromVersionId'], ['Checklist_Update', 'toVersionId']]) {
      expect(body).toContain(`update "${table}" set "${column}" = (d->>'keepId')::uuid where "${column}" = (d->>'id')::uuid;`)
    }
    expect(body).toMatch(/delete from "Guideline_Version" where "id" = \(d->>'id'\)::uuid and "guidelineId" = p_from;/)
  })

  it('moves the versions with their new number and file path', () => {
    expect(body).toMatch(/set "guidelineId" = p_into, "versionNo" = \(m->>'versionNo'\)::integer, "storagePath" = m->>'storagePath'/)
  })

  it('clears the target rows that would clash before moving', () => {
    expect(body).toMatch(/delete from "Guideline_Found_Pdf" t\s+where t."guidelineId" = p_into and exists[\s\S]*?f."url" = t."url"\);/)
    expect(body).toMatch(/delete from "Guideline_Change_Meaning" t\s+where t."guidelineId" = p_into and exists[\s\S]*?f."changeKey" = t."changeKey"\);/)
  })

  it('moves every tracking table to the target', () => {
    for (const table of ['Guideline_Source', 'Guideline_Check', 'Guideline_Found_Pdf', 'Guideline_Change_Meaning', 'Checklist_Update', 'Checklist_Suggestion', 'Notification']) {
      expect(body).toContain(`update "${table}" set "guidelineId" = p_into where "guidelineId" = p_from;`)
    }
  })

  it('stops if a version was left out, and only then deletes the empty checklist and guideline', () => {
    const leftOut = body.indexOf('"Guideline_Version" where "guidelineId" = p_from) then')
    const deleteGuideline = body.indexOf('delete from "Guideline" where "guidelineId" = p_from;')
    expect(leftOut).toBeGreaterThan(-1)
    expect(deleteGuideline).toBeGreaterThan(leftOut)
    expect(body).toMatch(/delete from "Checklist" where "guidelineId" = p_from and "projectId" is null;/)
  })
})
