import { supabase } from '../config/supabase.js'
import type { ChecklistItemStatus } from '../types/index.js'
import { fetchAllRows } from './paging.js'

/**
 * Answers that a whole-checklist audit filled in. Each is held in the head auditor's name, who never answers items,
 * until an auditor keeps, changes or adds to it: then its row becomes that auditor's.
 */
export interface FilledAnswers {
  /** The head auditor holding them; empty when there are none. */
  holderId: string
  itemIds: ReadonlySet<string>
}

export interface HeldAnswer {
  resultId: string
  result: ChecklistItemStatus
  findings: string | null
  evidenceImages: { url: string; name: string }[] | null
}

/** What Postgres and its API say for a table that isn't there: a database without the evidence tables. */
const NO_TABLE: readonly unknown[] = ['42P01', 'PGRST205']
const DUPLICATE_KEY = '23505'

const codeOf = (error: unknown): unknown => (error as { code?: unknown } | null)?.code

interface DecisionRow {
  itemId: string
  origin: string
  decidedAt: string
}

async function readDecisions(projectId: string, itemId?: string): Promise<DecisionRow[]> {
  try {
    return await fetchAllRows<DecisionRow>((from, to) => {
      const query = supabase.from('AI_Suggestion_Decision').select('itemId, origin, decidedAt').eq('projectId', projectId)
      return (itemId ? query.eq('itemId', itemId) : query).order('decidedAt').order('id').range(from, to)
    })
  } catch (error) {
    if (NO_TABLE.includes(codeOf(error))) return []
    throw error
  }
}

/** The items whose latest decision is the AI's own. Ties go to the later one in the list. */
function filledItems(decisions: readonly DecisionRow[]): Set<string> {
  const latest = new Map<string, DecisionRow>()
  for (const d of decisions) {
    const current = latest.get(d.itemId)
    if (!current || Date.parse(d.decidedAt) >= Date.parse(current.decidedAt)) latest.set(d.itemId, d)
  }
  return new Set([...latest.values()].filter((d) => d.origin === 'auto_fill').map((d) => d.itemId))
}

async function readFilled(projectId: string, itemId?: string): Promise<FilledAnswers> {
  const itemIds = filledItems(await readDecisions(projectId, itemId))
  if (itemIds.size === 0) return { holderId: '', itemIds }
  const { data, error } = await supabase.from('Audit_Project').select('headAuditorId').eq('projectId', projectId).maybeSingle()
  if (error) throw error
  return { holderId: (data as { headAuditorId: string | null } | null)?.headAuditorId ?? '', itemIds }
}

/** Which items of the project the AI filled in. Read the answers first: the AI marks an item before it answers it. */
export async function filledAnswersOf(projectId: string): Promise<FilledAnswers> {
  return readFilled(projectId)
}

export function isFilledByAi(row: { userId: string; itemId: string }, filled: FilledAnswers): boolean {
  return row.userId === filled.holderId && filled.itemIds.has(row.itemId)
}

interface ItemAnswers {
  holderId: string
  held: HeldAnswer | null
  hasOwn: boolean
}

async function answersOn(projectId: string, itemId: string, userId: string): Promise<ItemAnswers> {
  const filled = await readFilled(projectId, itemId)
  if (!filled.itemIds.has(itemId) || filled.holderId === '' || filled.holderId === userId) return { holderId: '', held: null, hasOwn: false }
  const { data, error } = await supabase.from('Audit_Result').select('resultId, userId, result, findings, evidenceImages').eq('projectId', projectId).eq('itemId', itemId)
  if (error) throw error
  const rows = (data ?? []) as (HeldAnswer & { userId: string })[]
  return { holderId: filled.holderId, held: rows.find((r) => r.userId === filled.holderId) ?? null, hasOwn: rows.some((r) => r.userId === userId) }
}

/** The AI's answer that this auditor sees on an item: null once they have one of their own. */
export async function heldAnswerFor(projectId: string, itemId: string, userId: string): Promise<HeldAnswer | null> {
  const { held, hasOwn } = await answersOn(projectId, itemId, userId)
  return hasOwn ? null : held
}

/**
 * Before an auditor saves anything on an item, and again after it: an answer the AI filled in becomes their row, and
 * goes when they have one. `result`, when it is another answer, drops the AI's reason and pictures.
 */
export async function takeOverFilledAnswer(projectId: string, itemId: string, userId: string, result: ChecklistItemStatus | null): Promise<void> {
  const { holderId, held, hasOwn } = await answersOn(projectId, itemId, userId)
  if (!held) return

  if (!hasOwn) {
    const another = result !== null && result !== held.result
    const { error } = await supabase
      .from('Audit_Result')
      .update({ userId, ...(another ? { findings: null, evidenceImages: [] } : {}) })
      .eq('resultId', held.resultId)
      .eq('userId', holderId)
    if (!error) return
    // The auditor's own answer came in between. It stays, and the AI's goes.
    if (codeOf(error) !== DUPLICATE_KEY) throw error
  }
  const { error } = await supabase.from('Audit_Result').delete().eq('resultId', held.resultId).eq('userId', holderId)
  if (error) throw error
}
