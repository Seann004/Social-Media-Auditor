import crypto from 'crypto'
import { supabase } from '../config/supabase.js'

/**
 * What a project's copy of a guideline copies its questions from: the checklist version it recorded when it was added,
 * or, without one, the library's own checklist. Before migration 018 is run there are no versions, and everything
 * works as it did.
 */

const ITEM_FIELDS = 'itemId,itemDescription,category,severity,reference,itemName,itemCode,rowType,helpText,verbatimClauseText,answerOptions,evidenceSource'
/** PostgREST: no such table, no such column. Postgres: undefined table, undefined column. */
const NO_TABLE = new Set(['PGRST205', 'PGRST204', '42P01', '42703'])
const IN_SIZE = 100

type Item = Record<string, any>
type DbError = { code?: string } | null

const missingTable = (error: DbError): boolean => NO_TABLE.has(error?.code ?? '')

export interface Clone {
  guidelineId: string
  originalGuidelineId?: string | null
  checklistVersionId?: string | null
}

/** The newest saved checklist version of a library guideline. Null when it has none. */
export async function newestChecklistVersionId(guidelineId: string): Promise<string | null> {
  const { data, error } = await supabase.from('Checklist_Version').select('id, major, minor').eq('guidelineId', guidelineId).not('major', 'is', null)
  if (error) {
    if (missingTable(error)) return null
    throw error
  }
  const rows = (data ?? []) as { id: string; major: number; minor: number }[]
  const newest = rows.reduce<typeof rows[number] | null>((best, v) => (!best || v.major > best.major || (v.major === best.major && v.minor > best.minor) ? v : best), null)
  return newest?.id ?? null
}

async function libraryChecklistId(guidelineId: string): Promise<string | null> {
  const { data, error } = await supabase.from('Checklist').select('checklistId').is('projectId', null).eq('guidelineId', guidelineId).limit(1)
  if (error) throw error
  return (data as { checklistId: string }[] | null)?.[0]?.checklistId ?? null
}

async function frozenItems(versionId: string): Promise<Item[] | null> {
  const { data, error } = await supabase.from('Checklist_Version').select('items').eq('id', versionId).maybeSingle()
  if (error) {
    if (missingTable(error)) return null
    throw error
  }
  return data ? ((data as { items: Item[] | null }).items ?? []) : null
}

/** Which of these questions are still in the library's own checklist. A copy may only point at one that is. */
async function stillLive(checklistId: string | null, itemIds: string[]): Promise<Set<string>> {
  const live = new Set<string>()
  if (checklistId === null) return live
  for (let from = 0; from < itemIds.length; from += IN_SIZE) {
    const { data, error } = await supabase.from('Checklist_Item').select('itemId').eq('checklistId', checklistId).in('itemId', itemIds.slice(from, from + IN_SIZE))
    if (error) throw error
    for (const row of (data ?? []) as { itemId: string }[]) live.add(row.itemId)
  }
  return live
}

/**
 * The questions to copy into a project's copy of a guideline, each with originalItemId set to its library question
 * (null when that question has been deleted since). Only one category when given. Null when there is nothing to copy from.
 */
export async function templateItems(clone: Clone, category?: string): Promise<Item[] | null> {
  const libraryId = clone.originalGuidelineId ?? clone.guidelineId
  const checklistId = await libraryChecklistId(libraryId)
  const frozen = clone.checklistVersionId ? await frozenItems(clone.checklistVersionId) : null
  if (frozen) {
    const wanted = category === undefined ? frozen : frozen.filter((i) => i.category === category)
    const live = await stillLive(checklistId, wanted.map((i) => i.itemId))
    return wanted.map((i) => ({ ...i, originalItemId: live.has(i.itemId) ? i.itemId : null }))
  }
  if (checklistId === null) return null
  let query = supabase.from('Checklist_Item').select(ITEM_FIELDS).order('itemId', { ascending: true }).eq('checklistId', checklistId)
  if (category !== undefined) query = query.eq('category', category)
  const { data, error } = await query
  if (error) throw error
  return ((data ?? []) as Item[]).map((i) => ({ ...i, originalItemId: i.itemId }))
}

/** The rows that put these questions into a project's checklist. */
export function projectRows(items: Item[], checklistId: string): Item[] {
  return items.map((item) => ({
    itemId: crypto.randomUUID(),
    originalItemId: item.originalItemId ?? null,
    checklistId,
    itemDescription: item.itemDescription,
    category: item.category,
    severity: item.severity,
    reference: item.reference ?? null,
    itemName: item.itemName ?? null,
    itemCode: item.itemCode ?? null,
    rowType: item.rowType ?? null,
    helpText: item.helpText ?? null,
    verbatimClauseText: item.verbatimClauseText ?? null,
    answerOptions: item.answerOptions ?? null,
    evidenceSource: item.evidenceSource ?? null,
  }))
}

/** Saves a new guideline's questions as its v1.0. A failure is logged: the first look at its versions makes v1.0 then. */
export async function saveFirstVersion(guidelineId: string, items: Item[], categories: string[], userId: string | null): Promise<void> {
  if (items.length === 0) return
  const { error } = await supabase.from('Checklist_Version').insert({
    id: crypto.randomUUID(), guidelineId, major: 1, minor: 0, items, categories, createdBy: userId || null,
  })
  if (error && !missingTable(error)) console.error(`[checklist-versions] v1.0 of guideline ${guidelineId} was not saved:`, (error as { message?: string }).message ?? error)
}
