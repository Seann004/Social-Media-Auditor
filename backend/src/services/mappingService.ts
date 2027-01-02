import { invalidateMappingCache } from './mappingCache.js'
import { derivedPairs, groupIndex } from './mappingGroups.js'
import { loadCheckedPairs, recordCheckedPairs } from './mappingLedger.js'
import { pickCandidates } from './mappingCandidates.js'
import { loadItemVectors } from './mappingEmbeddings.js'
import { cosine, createEmbedder, type Embedder } from '../lib/embedder.js'
import { supabase } from '../config/supabase.js'
import { checkMayAnswer } from '../features/assignments/access.js'
import { itemsFor } from '../features/assignments/counting.js'
import { afterAnswersChanged } from '../features/assignments/followUp.js'
import { workRepository } from '../features/assignments/supabaseRepository.js'
import { reconcileEffectiveStatus, assertProjectEditable, upsertAuditResult } from './dbService.js'
import { filledAnswersOf, isFilledByAi, takeOverFilledAnswer } from './filledAnswers.js'
import { fetchAllRows } from './paging.js'
import type { ChecklistItemStatus } from '../types/index.js'

export type AskModel = (systemPrompt: string, userPrompt: string) => Promise<any>
export type MappingRelation = 'equivalent' | 'partial'
export type MappingStatus = 'suggested' | 'confirmed' | 'rejected'

export interface GlobalItem {
  itemId: string
  guidelineId: string
  guidelineName: string
  shortName: string | null
  category: string
  itemDescription: string
  itemName: string | null
  itemCode: string | null
  reference: string | null
  verbatimClauseText: string | null
}

export interface MappingRow {
  mappingId: string
  itemIdA: string
  itemIdB: string
  relation: MappingRelation
  confidence: number | null
  rationale: string | null
  status: MappingStatus
  createdAt: string
  reviewedBy: string | null
  reviewedAt: string | null
  /** How the pair was decided. Missing on pairs decided before this was recorded. */
  reviewMethod?: 'single' | 'bulk' | 'manual' | null
  /** The relation the AI gave the pair, which the admin's edit does not change. */
  aiRelation?: MappingRelation | null
}

type EvidenceImage = { url: string; name: string }

const IN_CHUNK = 100
/** How many candidates an item gets when they can only be found by shared words. */
const WORD_CANDIDATES_PER_ITEM = 5
const MIN_SIMILARITY = 0.12
const ITEMS_PER_PROMPT = 8
const CLAUSE_CHARS = 150
/** The most pairs one prompt compares. An item with more candidates than this is spread over several prompts. */
export const MAX_PAIRS_PER_PROMPT = 40
/**
 * The closeness in meaning (cosine of two item vectors) from which a pair is shown to the AI. Every pair at or above it
 * is compared. Measured on 2 Jan 2027 with gemini-embedding-001 on 589 items of five guidelines: 0.82 keeps 95% of the
 * links the AI was at least 50% sure of, at about 7,800 pairs; 0.80 needs 18,800 pairs for 99%, and 0.84 keeps 84%.
 */
export const MIN_SEMANTIC_SIMILARITY = 0.82
/** How many matching prompts may be in flight at once. */
export const MAPPING_CONCURRENCY = 3

/** Link matching has its own model setting. The default is Claude's cheapest model, because an admin approves every link. */
const DEFAULT_MAPPING_MODEL = 'claude-haiku-5-5'

export function resolveMappingModel(env: Record<string, string | undefined>): string {
  return env.MAPPING_CLAUDE_MODEL?.trim() || DEFAULT_MAPPING_MODEL
}

export class MappingNotFoundError extends Error {
  constructor(message = 'Mapping not found.') {
    super(message)
  }
}

export class SuggestionNotFoundError extends Error {
  constructor() {
    super('That suggestion is no longer available.')
  }
}

export class MappingFailedError extends Error {}

export class InvalidLinkError extends Error {}

export { fetchAllRows }

function chunk<T>(list: T[], size = IN_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

export async function fetchAllIn<T>(ids: string[], page: (ids: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = []
  for (const part of chunk(ids)) {
    rows.push(...await fetchAllRows<T>((from, to) => page(part, from, to)))
  }
  return rows
}

export async function fetchGlobalItems(): Promise<GlobalItem[]> {
  const { data: checklists, error } = await supabase
    .from('Checklist')
    .select('checklistId, guidelineId, Guideline(guidelineName, shortName)')
    .is('projectId', null)
  if (error) throw error

  const byChecklist = new Map<string, { guidelineId: string; guidelineName: string; shortName: string | null }>()
  for (const c of (checklists ?? []) as any[]) {
    const g = c.Guideline
    byChecklist.set(c.checklistId, { guidelineId: c.guidelineId, guidelineName: g?.guidelineName ?? '', shortName: g?.shortName ?? null })
  }

  const items = await fetchAllIn<any>(Array.from(byChecklist.keys()), (ids, from, to) => supabase
    .from('Checklist_Item')
    .select('itemId, checklistId, category, itemDescription, itemName, itemCode, reference, verbatimClauseText')
    .in('checklistId', ids)
    .order('itemId')
    .range(from, to))

  return items.map((i) => {
    const g = byChecklist.get(i.checklistId)!
    return {
      itemId: i.itemId,
      guidelineId: g.guidelineId,
      guidelineName: g.guidelineName,
      shortName: g.shortName,
      category: i.category,
      itemDescription: i.itemDescription ?? '',
      itemName: i.itemName,
      itemCode: i.itemCode,
      reference: i.reference,
      verbatimClauseText: i.verbatimClauseText,
    }
  })
}

export async function fetchMappingRows(): Promise<MappingRow[]> {
  return fetchAllRows<MappingRow>((from, to) => supabase
    .from('Item_Mapping')
    .select('*')
    .order('mappingId')
    .range(from, to))
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'that', 'with', 'this', 'from', 'have', 'has', 'not', 'any', 'all', 'can', 'its',
  'must', 'shall', 'should', 'may', 'will', 'such', 'their', 'they', 'them', 'there', 'where', 'which', 'when',
  'into', 'been', 'being', 'does', 'other', 'than', 'also', 'more', 'each', 'whether', 'platform', 'service',
  'services', 'provider', 'providers', 'user', 'users', 'ensure', 'verify', 'check', 'appropriate', 'including',
])

function stem(word: string): string {
  if (word.length <= 4) return word
  let w = word.replace(/sses$/, 'ss').replace(/ies$/, 'y').replace(/([^s])s$/, '$1')
  if (w.length > 5) w = w.replace(/(ing|ed)$/, '')
  return w
}

export function tokenize(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z]{3,}/g) ?? []
  const out = new Set<string>()
  for (const w of words) {
    if (!STOP_WORDS.has(w)) out.add(stem(w))
  }
  return out
}

/** Rows such as "N/A" are not requirements: identical placeholders look alike to a vector, and there is nothing to compare. */
const MIN_CONTENT_WORDS = 3
export const isRequirement = (tokens: ReadonlySet<string>): boolean => tokens.size >= MIN_CONTENT_WORDS

export function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const w of a) if (b.has(w)) shared++
  return shared / Math.sqrt(a.size * b.size)
}

export function itemText(item: GlobalItem): string {
  return [item.itemName, item.itemDescription, (item.verbatimClauseText ?? '').slice(0, 300)].filter(Boolean).join(' ')
}

/** The prompt's S1/C2 labels and its "source" and "candidate" words mean nothing to a reader, so say what they stand for. */
function plainReason(reason: string): string {
  const plain = reason
    .replace(/\bS\d+\b/g, 'this item')
    .replace(/\bC\d+\b/g, 'the other item')
    .replace(/\b(?:the )?source item\b/gi, 'this item')
    .replace(/\b(?:the )?candidate(?: item)?\b/gi, 'the other item')
    .trim()
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}

function orderPair(x: string, y: string): [string, string] {
  const a = x.toLowerCase()
  const b = y.toLowerCase()
  return a < b ? [a, b] : [b, a]
}

export const MATCH_PROMPT = `You compare requirements from different online child safety guidelines (e.g. Malaysia ONSA 2025, UK Children's Code).
Each source item comes with a few candidate items from other guidelines. Decide which candidates check the same obligation.

- "equivalent": an auditor checking one platform would give the same answer to both items.
- "partial": they overlap, but one is broader, narrower or adds extra conditions.
- Leave a candidate out if it only shares a topic. Most source items have zero or one real match.
- Only use "equivalent" when you are confident; when unsure, use "partial".
- "confidence" is a number from 0 to 1 for how sure you are that the pair really is a match. Use 0.9 or more only when the wording and scope are essentially the same, 0.5 to 0.8 when they clearly overlap but differ in scope, and below 0.5 for a weak or doubtful link. Do not give every pair the same number.
- In "reason", never mention the S1 or C2 style labels; say "this item" and "the other item" instead.

Return JSON only:
{"matches":[{"source":"S1","candidate":"C2","relation":"equivalent","confidence":0.85,"reason":"one short sentence"}]}`

/**
 * Chooses the items of other guidelines to show the AI for one item: every item close enough in meaning, the closest
 * first. Where a vector is missing, the best few by shared words are used instead (`limit`). `isNew` leaves out pairs
 * that need no comparing. Exported so that its recall can be measured.
 */
export function candidatePicker(
  others: readonly GlobalItem[],
  vectors: ReadonlyMap<string, number[]>,
  isNew: (a: string, b: string) => boolean = () => true,
  limit: number = WORD_CANDIDATES_PER_ITEM,
): (item: GlobalItem) => GlobalItem[] {
  const otherTokens = others.map((o) => tokenize(itemText(o)))
  const byId = new Map(others.map((o) => [o.itemId, o]))
  const real = new Set(others.filter((o, idx) => isRequirement(otherTokens[idx])).map((o) => o.itemId))
  return (item) => {
    const t = tokenize(itemText(item))
    if (!isRequirement(t)) return []
    const mine = vectors.get(item.itemId.toLowerCase())
    const lexical = others
      .map((o, idx) => ({ id: o.itemId, score: similarity(t, otherTokens[idx]) }))
      .filter(({ id, score }) => score >= MIN_SIMILARITY && (mine === undefined || !vectors.has(id.toLowerCase())))
    const semantic = mine === undefined
      ? []
      : others
        .flatMap((o) => {
          const theirs = vectors.get(o.itemId.toLowerCase())
          return theirs === undefined || !real.has(o.itemId) ? [] : [{ id: o.itemId, score: cosine(mine, theirs) }]
        })
        .filter(({ score }) => score >= MIN_SEMANTIC_SIMILARITY)
        .sort((a, b) => b.score - a.score)
    // Picked before dropping pairs already compared, so running again never reaches further down the list of words.
    return [...semantic.map((s) => s.id), ...pickCandidates(lexical, null, limit)].filter((id) => isNew(item.itemId, id)).map((id) => byId.get(id) as GlobalItem)
  }
}

interface ItemWork {
  item: GlobalItem
  candidates: GlobalItem[]
}

/** Divides the work over prompts, so that none holds more than ITEMS_PER_PROMPT items or MAX_PAIRS_PER_PROMPT pairs. */
function intoPrompts(work: readonly ItemWork[]): ItemWork[][] {
  const parts = work.flatMap((w) => chunk(w.candidates, MAX_PAIRS_PER_PROMPT).map((candidates) => ({ item: w.item, candidates })))
  const prompts: ItemWork[][] = []
  let pairs = 0
  for (const part of parts) {
    const last = prompts[prompts.length - 1]
    if (last && last.length < ITEMS_PER_PROMPT && pairs + part.candidates.length <= MAX_PAIRS_PER_PROMPT) {
      prompts[prompts.length - 1] = [...last, part]
      pairs += part.candidates.length
    } else {
      prompts.push([part])
      pairs = part.candidates.length
    }
  }
  return prompts
}

/** Compares every item of one guideline with the items of all the other guidelines. New pairs are saved as "suggested" for an admin to review. */
export async function generateMappingsForGuideline(guidelineId: string, ask: AskModel, embedder: Embedder | null = createEmbedder()) {
  const all = await fetchGlobalItems()
  const own = all.filter((i) => i.guidelineId === guidelineId)
  const others = all.filter((i) => i.guidelineId !== guidelineId)
  if (own.length === 0) throw new MappingNotFoundError('Guideline not found or it has no checklist items.')
  if (others.length === 0) return { checked: own.length, suggested: 0, failedBatches: 0 }

  const existing = new Set((await fetchMappingRows()).map((m) => `${m.itemIdA}|${m.itemIdB}`))
  const checked = await loadCheckedPairs()
  // Without vectors (no embedder, or it failed) this is empty and candidates come from shared words only.
  const vectors = embedder === null ? new Map<string, number[]>() : await loadItemVectors(all.filter((i) => isRequirement(tokenize(itemText(i)))).map((i) => ({ itemId: i.itemId, text: itemText(i) })), embedder)
  const isNew = (a: string, b: string): boolean => {
    const key = orderPair(a, b).join('|')
    return !existing.has(key) && !checked.has(key)
  }
  const pick = candidatePicker(others, vectors, isNew)

  const work = own
    .map((item) => ({ item, candidates: pick(item) }))
    .filter((w) => w.candidates.length > 0)

  const batches = intoPrompts(work)

  let suggested = 0
  let failedBatches = 0
  let lastError: unknown = null
  const totalBatches = batches.length

  const runBatch = async (batch: typeof work, batchNo: number): Promise<void> => {
    const refs = new Map<string, string>()
    let candidateNo = 0

    const payload = batch.map((w, idx) => {
      const sourceRef = `S${idx + 1}`
      refs.set(sourceRef, w.item.itemId)
      return {
        source: sourceRef,
        text: w.item.itemDescription,
        clause: (w.item.verbatimClauseText ?? '').slice(0, CLAUSE_CHARS),
        candidates: w.candidates.map((c) => {
          const ref = `C${++candidateNo}`
          refs.set(ref, c.itemId)
          return { candidate: ref, guideline: c.shortName || c.guidelineName, text: c.itemDescription }
        }),
      }
    })

    try {
      const parsed = await ask(MATCH_PROMPT, JSON.stringify(payload))
      const rows = []
      const seen = new Set<string>()
      for (const m of Array.isArray(parsed?.matches) ? parsed.matches : []) {
        const source = refs.get(m?.source)
        const candidate = refs.get(m?.candidate)
        if (!source || !candidate) continue
        const allowed = batch.find((w) => w.item.itemId === source)?.candidates.some((c) => c.itemId === candidate)
        if (!allowed) continue

        const [itemIdA, itemIdB] = orderPair(source, candidate)
        const key = `${itemIdA}|${itemIdB}`
        if (seen.has(key) || existing.has(key)) continue
        seen.add(key)

        const confidence = Number(m.confidence)
        rows.push({
          itemIdA,
          itemIdB,
          relation: m.relation === 'equivalent' ? 'equivalent' : 'partial',
          aiRelation: m.relation === 'equivalent' ? 'equivalent' : 'partial',
          confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : null,
          rationale: typeof m.reason === 'string' ? plainReason(m.reason).slice(0, 500) : null,
          status: 'suggested',
        })
      }

      if (rows.length > 0) {
        const { data, error } = await supabase
          .from('Item_Mapping')
          .upsert(rows, { onConflict: 'itemIdA,itemIdB', ignoreDuplicates: true })
          .select('mappingId')
        invalidateMappingCache()
        if (error) throw error
        rows.forEach((r) => existing.add(`${r.itemIdA}|${r.itemIdB}`))
        suggested += data?.length ?? 0
      }
      // Every pair this batch offered has now been compared, matched or not.
      await recordCheckedPairs(batch.flatMap((w) => w.candidates.map((c) => orderPair(w.item.itemId, c.itemId).join('|'))))
    } catch (error) {
      failedBatches++
      lastError = error
      console.error(`Mapping batch ${batchNo} failed for guideline ${guidelineId}:`, error)
    }
  }

  // A few batches at a time: faster, and the Claude library's rate-limit waits still pace them.
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < batches.length) {
      const at = next++
      await runBatch(batches[at], at + 1)
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAPPING_CONCURRENCY, batches.length) }, worker))

  if (totalBatches > 0 && failedBatches === totalBatches) {
    const reason = lastError instanceof Error ? lastError.message : String(lastError)
    throw new MappingFailedError(`AI matching failed for every batch. ${reason.slice(0, 300)}`)
  }
  return { checked: own.length, suggested, failedBatches }
}

interface ProjectItem {
  itemId: string
  originalItemId: string
}

/** This project's own checklist items that point back to a library item. Switched-off categories and items the project added itself are left out. */
async function fetchProjectLibraryItems(projectId: string): Promise<ProjectItem[]> {
  const { data: checklists, error } = await supabase.from('Checklist').select('checklistId').eq('projectId', projectId)
  if (error) throw error
  const checklistIds = ((checklists ?? []) as { checklistId: string }[]).map((c) => c.checklistId)
  if (checklistIds.length === 0) return []
  return fetchAllIn<ProjectItem>(checklistIds, (ids, from, to) => supabase
    .from('Checklist_Item')
    .select('itemId, originalItemId')
    .in('checklistId', ids)
    .not('category', 'like', '__deactivated__%')
    .not('originalItemId', 'is', null)
    .order('itemId')
    .range(from, to))
}

/** The admin's decision on one pair. Only confirmed pairs are shown to auditors. */
export async function reviewMapping(mappingId: string, status: MappingStatus, relation: MappingRelation | undefined, userId: string) {
  const values: Record<string, unknown> = { status, reviewedBy: userId, reviewedAt: new Date().toISOString(), reviewMethod: 'single' }
  if (relation) values.relation = relation
  const { data, error } = await supabase
    .from('Item_Mapping')
    .update(values)
    .eq('mappingId', mappingId)
    .select('mappingId, status, relation')
  invalidateMappingCache()
  if (error) throw error
  if (!data || data.length === 0) throw new MappingNotFoundError()
  return data[0]
}

/**
 * A link the admin adds by hand, for a match the AI missed. It is approved at once. When the two items already have a
 * pair, from the AI or an earlier decision, that pair is approved with the chosen relation instead.
 */
export async function addManualLink(itemIdA: string, itemIdB: string, relation: MappingRelation, note: string | null, userId: string) {
  const items = await fetchGlobalItems()
  const byId = new Map(items.map((i) => [i.itemId.toLowerCase(), i]))
  const a = byId.get(itemIdA.toLowerCase())
  const b = byId.get(itemIdB.toLowerCase())
  if (!a || !b) throw new InvalidLinkError('Both items must be checklist items of a framework.')
  if (a.guidelineId === b.guidelineId) throw new InvalidLinkError('Pick items from two different frameworks.')

  const [first, second] = orderPair(a.itemId, b.itemId)
  const { data: existing, error: findError } = await supabase
    .from('Item_Mapping')
    .select('mappingId')
    .eq('itemIdA', first)
    .eq('itemIdB', second)
  if (findError) throw findError
  if (existing && existing.length > 0) {
    const updated = await reviewMapping(existing[0].mappingId, 'confirmed', relation, userId)
    return { ...updated, created: false }
  }

  const { data, error } = await supabase
    .from('Item_Mapping')
    .insert({
      itemIdA: first,
      itemIdB: second,
      relation,
      confidence: null,
      rationale: note?.trim() ? note.trim().slice(0, 500) : null,
      status: 'confirmed',
      reviewedBy: userId,
      reviewedAt: new Date().toISOString(),
      reviewMethod: 'manual',
    })
    .select('mappingId, status, relation')
  invalidateMappingCache()
  if (error) throw error
  return { ...data![0], created: true }
}

export function describeItem(item: GlobalItem | undefined) {
  if (!item) return null
  return {
    itemId: item.itemId,
    guidelineId: item.guidelineId,
    guidelineName: item.shortName || item.guidelineName,
    category: item.category,
    itemCode: item.itemCode,
    text: item.itemDescription,
    reference: item.reference,
    clause: item.verbatimClauseText,
  }
}

/** The pairs an admin approved that are both in this project, with the project's own item ids. */
export async function fetchProjectSimilarItems(projectId: string) {
  const projectItems = await fetchProjectLibraryItems(projectId)
  const projectItemByLibraryItem = new Map(projectItems.map((i) => [i.originalItemId.toLowerCase(), i.itemId]))
  if (projectItemByLibraryItem.size === 0) return []

  const [rows, items] = await Promise.all([fetchMappingRows(), fetchGlobalItems()])
  const byId = new Map(items.map((i) => [i.itemId.toLowerCase(), i]))

  const confirmed = rows.filter((m) => m.status === 'confirmed')
  // Items of one group are the same as each other, also when no admin linked a particular two directly.
  const derived = derivedPairs(confirmed, new Set(projectItemByLibraryItem.keys()), rows.filter((m) => m.status === 'rejected')).map((d) => ({
    mappingId: d.mappingId,
    itemIdA: d.itemIdA,
    itemIdB: d.itemIdB,
    relation: d.relation,
    confidence: null as number | null,
    rationale: 'Linked through the other items in the same group.',
    status: 'confirmed' as const,
    createdAt: '',
    derived: true,
  }))

  return [...confirmed.map((m) => ({ ...m, derived: false })), ...derived]
    .filter((m) => projectItemByLibraryItem.has(m.itemIdA.toLowerCase()) && projectItemByLibraryItem.has(m.itemIdB.toLowerCase()))
    .map((m) => ({
      mappingId: m.mappingId,
      relation: m.relation,
      confidence: m.confidence,
      rationale: m.rationale,
      status: m.status,
      createdAt: m.createdAt,
      derived: m.derived,
      projectItemIdA: projectItemByLibraryItem.get(m.itemIdA.toLowerCase())!,
      projectItemIdB: projectItemByLibraryItem.get(m.itemIdB.toLowerCase())!,
      itemA: describeItem(byId.get(m.itemIdA.toLowerCase())),
      itemB: describeItem(byId.get(m.itemIdB.toLowerCase())),
    }))
    .filter((m) => m.itemA && m.itemB)
    .sort((a, b) => Number(a.derived) - Number(b.derived) || b.createdAt.localeCompare(a.createdAt))
}

export interface AnswerSuggestion {
  itemId: string
  guidelineId: string
  suggestedStatus: ChecklistItemStatus
  relation: MappingRelation
  sourceProjectId: string
  sourceProjectTitle: string
  sourceGuideline: string
  sourceItemId: string
  sourceItemCode: string | null
  sourceItemText: string | null
  findings: string | null
  evidenceCount: number
  answeredAt: string
  otherSources: number
}

async function fetchSourceProjects(userId: string, platform: string, excludeProjectId: string): Promise<Map<string, string>> {
  const [{ data: owned, error: ownedError }, { data: memberships, error: memberError }] = await Promise.all([
    supabase.from('Audit_Project').select('projectId, projectTitle')
      .eq('headAuditorId', userId).eq('smPlatform', platform).eq('submissionStatus', 'approved'),
    supabase.from('Project_Member').select('projectId').eq('userId', userId),
  ])
  if (ownedError) throw ownedError
  if (memberError) throw memberError

  const titles = new Map<string, string>()
  for (const p of (owned ?? []) as any[]) titles.set(p.projectId, p.projectTitle)

  const memberIds = ((memberships ?? []) as any[]).map((m) => m.projectId as string).filter((pid) => !titles.has(pid))
  const memberProjects = await fetchAllIn<any>(memberIds, (ids, from, to) => supabase
    .from('Audit_Project')
    .select('projectId, projectTitle')
    .in('projectId', ids)
    .eq('smPlatform', platform)
    .eq('submissionStatus', 'approved')
    .order('projectId')
    .range(from, to))
  for (const p of memberProjects) titles.set(p.projectId, p.projectTitle)

  titles.delete(excludeProjectId)
  return titles
}

/** The items this auditor has answered, and those the AI filled in: neither is offered an answer, or written over. */
async function answeredItems(projectId: string, userId: string): Promise<Set<string>> {
  const rows = await fetchAllRows<{ itemId: string; userId: string }>((from, to) => supabase
    .from('Audit_Result').select('itemId, userId')
    .eq('projectId', projectId)
    .order('resultId').range(from, to))
  const filled = await filledAnswersOf(projectId)
  return new Set(rows.filter((r) => r.userId === userId || isFilledByAi(r, filled)).map((r) => r.itemId))
}

/** Whether this auditor may answer an item now: in a divided project only their own, until they submit them. */
async function answerableItems(projectId: string, userId: string): Promise<(itemId: string) => boolean> {
  const work = await workRepository.load(projectId)
  const own = work === null ? null : itemsFor(work, userId)
  if (own === null) return () => true
  if (work!.submittedBy.includes(userId)) return () => false
  return (itemId) => own.has(itemId)
}

export async function fetchProjectSuggestions(projectId: string, userId: string): Promise<AnswerSuggestion[]> {
  const { data: project, error: projectError } = await supabase
    .from('Audit_Project')
    .select('smPlatform, submissionStatus, projectTitle')
    .eq('projectId', projectId)
    .single()
  if (projectError) throw projectError
  const status = (project as any).submissionStatus
  if (status === 'pending_review' || status === 'approved') return []

  const { data: checklists, error: clError } = await supabase
    .from('Checklist')
    .select('checklistId, guidelineId')
    .eq('projectId', projectId)
  if (clError) throw clError
  const guidelineByChecklist = new Map(((checklists ?? []) as any[]).map((c) => [c.checklistId as string, c.guidelineId as string]))
  if (guidelineByChecklist.size === 0) return []

  const mayAnswer = await answerableItems(projectId, userId)
  const items = (await fetchAllIn<{ itemId: string; checklistId: string; originalItemId: string }>(Array.from(guidelineByChecklist.keys()), (ids, from, to) => supabase
    .from('Checklist_Item')
    .select('itemId, checklistId, originalItemId')
    .in('checklistId', ids)
    .not('category', 'like', '__deactivated__%')
    .not('originalItemId', 'is', null)
    .order('itemId')
    .range(from, to))).filter((i) => mayAnswer(i.itemId))
  if (items.length === 0) return []

  const [answered, dismissedRows, mappings] = await Promise.all([
    answeredItems(projectId, userId),
    fetchAllRows<{ itemId: string; sourceItemId: string | null }>((from, to) => supabase
      .from('Suggestion_Decision').select('itemId, sourceItemId')
      .eq('projectId', projectId).eq('userId', userId).eq('decision', 'dismissed')
      .order('decisionId').range(from, to)),
    fetchMappingRows(),
  ])
  const dismissed = new Set(dismissedRows.map((r) => `${r.itemId}|${r.sourceItemId}`))

  const links = new Map<string, { otherId: string; relation: MappingRelation }[]>()
  const confirmedMappings = mappings.filter((m) => m.status === 'confirmed')
  const linkRows = [...confirmedMappings, ...derivedPairs(confirmedMappings, undefined, mappings.filter((m) => m.status === 'rejected')).map((d) => ({ ...d, status: 'confirmed' as const }))]
  for (const m of linkRows) {
    if (m.status !== 'confirmed') continue
    const relation = m.relation
    const a = m.itemIdA.toLowerCase()
    const b = m.itemIdB.toLowerCase()
    if (!links.has(a)) links.set(a, [])
    if (!links.has(b)) links.set(b, [])
    links.get(a)!.push({ otherId: b, relation })
    links.get(b)!.push({ otherId: a, relation })
  }

  const targets = items.filter((i) => !answered.has(i.itemId) && links.has(i.originalItemId.toLowerCase()))
  if (targets.length === 0) return []

  const titles = await fetchSourceProjects(userId, (project as any).smPlatform, projectId)
  // The project's own other guidelines are a source too, so overlapping items are answered once.
  titles.set(projectId, (project as any).projectTitle ?? '')
  const sourceProjectIds = Array.from(titles.keys())
  if (sourceProjectIds.length === 0) return []

  const sourceChecklists = await fetchAllIn<any>(sourceProjectIds, (ids, from, to) => supabase
    .from('Checklist')
    .select('checklistId, projectId, Guideline(guidelineName, shortName)')
    .in('projectId', ids)
    .order('checklistId')
    .range(from, to))
  const checklistInfo = new Map<string, { projectId: string; guideline: string }>()
  for (const c of sourceChecklists) {
    const g = c.Guideline
    checklistInfo.set(c.checklistId, { projectId: c.projectId, guideline: g?.shortName || g?.guidelineName || '' })
  }
  if (checklistInfo.size === 0) return []

  const [sourceItems, results, resolutions] = await Promise.all([
    fetchAllIn<{ itemId: string; checklistId: string; itemCode: string | null; reference: string | null; originalItemId: string; itemDescription: string | null }>(Array.from(checklistInfo.keys()), (ids, from, to) => supabase
      .from('Checklist_Item')
      .select('itemId, checklistId, itemCode, reference, originalItemId, itemDescription')
      .in('checklistId', ids)
      .not('category', 'like', '__deactivated__%')
      .not('originalItemId', 'is', null)
      .order('itemId')
      .range(from, to)),
    fetchAllIn<{ projectId: string; itemId: string; userId: string; result: string; findings: string | null; evidenceCount: number | null; timeSubmitted: string }>(sourceProjectIds, (ids, from, to) => supabase
      .from('Audit_Result')
      .select('projectId, itemId, userId, result, findings, evidenceCount, timeSubmitted')
      .in('projectId', ids)
      .order('resultId')
      .range(from, to)),
    fetchAllIn<{ projectId: string; itemId: string; resolvedStatus: string }>(sourceProjectIds, (ids, from, to) => supabase
      .from('Checklist_Resolution')
      .select('projectId, itemId, resolvedStatus')
      .in('projectId', ids)
      .order('resolutionId')
      .range(from, to)),
  ])

  // Of another project that was divided, only the answers that counted.
  const works = await workRepository.loadMany(sourceProjectIds.filter((id) => id !== projectId))
  const counting = results.filter((r) => {
    const work = works.get(r.projectId)
    return !work?.divided || itemsFor(work, r.userId)?.has(r.itemId)
  })
  const resultsByItem = new Map<string, typeof results>()
  for (const r of counting) {
    if (!resultsByItem.has(r.itemId)) resultsByItem.set(r.itemId, [])
    resultsByItem.get(r.itemId)!.push(r)
  }
  const resolutionByItem = new Map(resolutions.map((r) => [`${r.projectId}|${r.itemId}`, r.resolvedStatus]))

  type SourceAnswer = Omit<AnswerSuggestion, 'itemId' | 'guidelineId' | 'relation' | 'otherSources'>
  const answersByOriginal = new Map<string, SourceAnswer[]>()
  for (const si of sourceItems) {
    const info = checklistInfo.get(si.checklistId)
    if (!info) continue
    // Inside the current project only the auditor's own answers count; other projects are already approved.
    const rows = (resultsByItem.get(si.itemId) ?? []).filter((r) => info.projectId !== projectId || r.userId === userId)
    if (rows.length === 0) continue

    const effective = reconcileEffectiveStatus(rows.map((r) => r.result), resolutionByItem.get(`${info.projectId}|${si.itemId}`))
    if (effective === 'needs_review' || effective === 'not_started') continue
    const agreeing = rows.filter((r) => r.result === effective)

    const original = si.originalItemId.toLowerCase()
    if (!answersByOriginal.has(original)) answersByOriginal.set(original, [])
    answersByOriginal.get(original)!.push({
      suggestedStatus: effective as ChecklistItemStatus,
      sourceProjectId: info.projectId,
      sourceProjectTitle: titles.get(info.projectId) ?? '',
      sourceGuideline: info.guideline,
      sourceItemId: si.itemId,
      sourceItemCode: si.itemCode || si.reference,
      sourceItemText: si.itemDescription ?? null,
      findings: agreeing.map((r) => r.findings).find((f) => f && f.trim()) ?? null,
      evidenceCount: agreeing.reduce((sum, r) => sum + (r.evidenceCount ?? 0), 0),
      answeredAt: rows.reduce((latest, r) => (r.timeSubmitted > latest ? r.timeSubmitted : latest), rows[0].timeSubmitted),
    })
  }

  const suggestions: AnswerSuggestion[] = []
  for (const target of targets) {
    const options = links.get(target.originalItemId.toLowerCase())!
      .flatMap((link) => (answersByOriginal.get(link.otherId) ?? []).map((a) => ({ ...a, relation: link.relation })))
      .filter((a) => !dismissed.has(`${target.itemId}|${a.sourceItemId}`))
    if (options.length === 0) continue

    options.sort((a, b) => {
      if (a.relation !== b.relation) return a.relation === 'equivalent' ? -1 : 1
      return b.answeredAt.localeCompare(a.answeredAt)
    })
    suggestions.push({
      itemId: target.itemId,
      guidelineId: guidelineByChecklist.get(target.checklistId)!,
      ...options[0],
      otherSources: options.length - 1,
    })
  }
  return suggestions
}

/** The pictures behind the suggested answers. Inside the auditor's own project: only their own. */
async function fetchSourceEvidence(suggestions: AnswerSuggestion[], projectId: string, userId: string): Promise<Map<string, EvidenceImage[]>> {
  const out = new Map<string, EvidenceImage[]>()
  const withEvidence = suggestions.filter((s) => s.evidenceCount > 0)
  const byProject = new Map<string, AnswerSuggestion[]>()
  for (const s of withEvidence) {
    if (!byProject.has(s.sourceProjectId)) byProject.set(s.sourceProjectId, [])
    byProject.get(s.sourceProjectId)!.push(s)
  }

  for (const [sourceProjectId, list] of byProject) {
    const statusByItem = new Map(list.map((s) => [s.sourceItemId, s.suggestedStatus]))
    const rows = await fetchAllIn<{ itemId: string; userId: string; result: string; evidenceImages: EvidenceImage[] | null }>(Array.from(statusByItem.keys()), (ids, from, to) => supabase
      .from('Audit_Result')
      .select('itemId, userId, result, evidenceImages')
      .eq('projectId', sourceProjectId)
      .in('itemId', ids)
      .gt('evidenceCount', 0)
      .order('resultId')
      .range(from, to))

    for (const r of rows) {
      if (r.result !== statusByItem.get(r.itemId)) continue
      if (sourceProjectId === projectId && r.userId !== userId) continue
      const key = `${sourceProjectId}|${r.itemId}`
      const images = out.get(key) ?? []
      for (const img of r.evidenceImages ?? []) {
        if (!images.some((existing) => existing.url === img.url)) images.push(img)
      }
      out.set(key, images)
    }
  }
  return out
}

export interface AcceptedAnswer {
  itemId: string
  result: ChecklistItemStatus
  notes: string | null
  findings: string | null
  timeSubmitted: string
}

/** `from` limits the copy to answers given in this same project, and to one item of it when `sourceItemId` is set. */
export async function acceptSuggestions(
  projectId: string,
  userId: string,
  itemIds: string[],
  from?: { sourceItemId?: string },
): Promise<AcceptedAnswer[]> {
  await assertProjectEditable(projectId)
  const work = await workRepository.load(projectId)
  // Asked for by the auditor: an item that isn't theirs any more is refused, not skipped.
  if (!from && work !== null) for (const itemId of itemIds) checkMayAnswer(work, itemId, userId)
  const wanted = new Set(itemIds)
  const picked = (await fetchProjectSuggestions(projectId, userId))
    .filter((s) => wanted.has(s.itemId) && s.relation === 'equivalent')
    .filter((s) => !from || (s.sourceProjectId === projectId && (!from.sourceItemId || s.sourceItemId === from.sourceItemId)))
  if (picked.length === 0) return []

  const evidence = await fetchSourceEvidence(picked, projectId, userId)
  const now = new Date().toISOString()
  const rows = picked.map((s) => ({
    projectId,
    itemId: s.itemId,
    userId,
    guidelineId: s.guidelineId,
    result: s.suggestedStatus,
    notes: `${from ? 'Filled in from' : 'Reused from'} "${s.sourceProjectTitle}" (${s.sourceGuideline}${s.sourceItemCode ? ` ${s.sourceItemCode}` : ''})`,
    findings: s.findings,
    evidenceImages: evidence.get(`${s.sourceProjectId}|${s.sourceItemId}`) ?? [],
    timeSubmitted: now,
  }))

  const { data, error } = await supabase
    .from('Audit_Result')
    .upsert(rows, { onConflict: 'projectId,itemId,userId', ignoreDuplicates: true })
    .select('itemId, result, notes, findings, timeSubmitted')
  if (error) throw error
  const inserted = (data ?? []) as AcceptedAnswer[]
  // An answer the AI filled in at this very moment doesn't stay beside the auditor's.
  const filled = await filledAnswersOf(projectId)
  for (const row of inserted) {
    if (filled.itemIds.has(row.itemId)) await takeOverFilledAnswer(projectId, row.itemId, userId, row.result)
  }

  await afterAnswersChanged(projectId, work, inserted.map((r) => r.itemId))

  if (inserted.length > 0) {
    const bySource = new Map(picked.map((s) => [s.itemId, s]))
    const { error: decisionError } = await supabase
      .from('Suggestion_Decision')
      .insert(inserted.map((r) => ({
        projectId,
        userId,
        itemId: r.itemId,
        sourceProjectId: bySource.get(r.itemId)!.sourceProjectId,
        sourceItemId: bySource.get(r.itemId)!.sourceItemId,
        decision: 'accepted',
      })))
    if (decisionError) throw decisionError
  }
  return inserted
}

export async function dismissSuggestion(projectId: string, userId: string, itemId: string, sourceItemId: string): Promise<void> {
  await assertProjectEditable(projectId)
  const suggestion = (await fetchProjectSuggestions(projectId, userId))
    .find((s) => s.itemId === itemId && s.sourceItemId === sourceItemId)
  if (!suggestion) throw new SuggestionNotFoundError()

  const { error } = await supabase
    .from('Suggestion_Decision')
    .insert({ projectId, userId, itemId, sourceProjectId: suggestion.sourceProjectId, sourceItemId, decision: 'dismissed' })
  if (error) throw error
}

/**
 * The items of this project that an admin approved as the same requirement as `answeredItemId`. It reads only what
 * this one item needs, because it runs every time an answer is saved.
 */
async function sameRequirementTargets(projectId: string, answeredItemId: string): Promise<string[]> {
  const { data: own, error } = await supabase.from('Checklist_Item').select('originalItemId').eq('itemId', answeredItemId).maybeSingle()
  if (error) throw error
  const original = (own as { originalItemId: string | null } | null)?.originalItemId?.toLowerCase()
  if (!original) return []

  // The whole group counts, not only the items linked to this one directly, but never a pair the admin rejected.
  const linksWith = (status: MappingStatus) => fetchAllRows<MappingRow>((from, to) => {
    const query = supabase.from('Item_Mapping').select('itemIdA, itemIdB, relation').eq('status', status)
    return (status === 'confirmed' ? query.eq('relation', 'equivalent') : query).order('mappingId').range(from, to)
  })
  const edges = await linksWith('confirmed')
  if (edges.length === 0) return []
  const others = (groupIndex(edges, await linksWith('rejected')).get(original) ?? []).filter((id) => id !== original)
  if (others.length === 0) return []

  const { data: checklists, error: clError } = await supabase.from('Checklist').select('checklistId').eq('projectId', projectId)
  if (clError) throw clError
  const checklistIds = ((checklists ?? []) as { checklistId: string }[]).map((c) => c.checklistId)
  if (checklistIds.length === 0) return []
  const items = await fetchAllIn<{ itemId: string }>(others, (ids, from, to) => supabase
    .from('Checklist_Item')
    .select('itemId')
    .in('checklistId', checklistIds)
    .in('originalItemId', ids)
    .not('category', 'like', '__deactivated__%')
    .order('itemId')
    .range(from, to))
  return items.map((i) => i.itemId)
}

/** A filled-in answer counts as untouched while it was saved no later than this long after it was filled in. */
const UNTOUCHED_WINDOW_MS = 5000

/**
 * Items linked to `answeredItemId` as the same requirement, that are already answered and should follow it:
 * their answer is the one the answered item had before, or they were filled in from it and not changed since.
 * An answer the auditor chose differently on purpose is left alone.
 */
async function followLinkedAnswers(
  projectId: string,
  userId: string,
  answeredItemId: string,
  newResult: ChecklistItemStatus,
  previousResult: ChecklistItemStatus | null,
  targets: string[],
): Promise<AcceptedAnswer[]> {
  if (targets.length === 0) return []

  const [{ data: rows, error }, { data: decisions, error: decisionError }] = await Promise.all([
    supabase.from('Audit_Result').select('itemId, result, notes, findings, timeSubmitted')
      .eq('projectId', projectId).eq('userId', userId).in('itemId', targets),
    supabase.from('Suggestion_Decision').select('decisionId, itemId, decidedAt')
      .eq('projectId', projectId).eq('userId', userId).eq('sourceItemId', answeredItemId).eq('decision', 'accepted').in('itemId', targets),
  ])
  if (error) throw error
  if (decisionError) throw decisionError

  const decisionOf = new Map(((decisions ?? []) as { decisionId: string; itemId: string; decidedAt: string }[]).map((d) => [d.itemId, d]))
  const out: AcceptedAnswer[] = []
  for (const row of (rows ?? []) as { itemId: string; result: ChecklistItemStatus; notes: string | null; findings: string | null; timeSubmitted: string }[]) {
    if (row.result === newResult) continue
    const decision = decisionOf.get(row.itemId)
    const untouched = !!decision && Date.parse(row.timeSubmitted) <= Date.parse(decision.decidedAt) + UNTOUCHED_WINDOW_MS
    if (row.result !== previousResult && !untouched) continue

    await upsertAuditResult(projectId, row.itemId, userId, '', newResult, row.notes ?? '')
    const savedAt = new Date().toISOString()
    // The new fill-in time keeps the answer counted as untouched for the next change.
    if (decision) {
      const { error: stampError } = await supabase.from('Suggestion_Decision').update({ decidedAt: savedAt }).eq('decisionId', decision.decisionId)
      if (stampError) throw stampError
    }
    out.push({ itemId: row.itemId, result: newResult, notes: row.notes, findings: row.findings, timeSubmitted: savedAt })
  }
  return out
}

/**
 * After an auditor answers an item, the items of this project that an admin approved as the same requirement
 * follow it: an unanswered one gets the answer, and one that was filled in from it (or still matched its earlier
 * answer) is changed to the new one. "Partly overlaps" items are not touched: they stay suggestions for the auditor
 * to check. A failure here never undoes the answer that was just saved.
 */
export async function fillInSameRequirement(
  projectId: string,
  userId: string,
  answeredItemId: string,
  newResult?: ChecklistItemStatus,
  previousResult: ChecklistItemStatus | null = null,
): Promise<AcceptedAnswer[]> {
  const out: AcceptedAnswer[] = []
  let linked: string[]
  try {
    const mayAnswer = await answerableItems(projectId, userId)
    linked = (await sameRequirementTargets(projectId, answeredItemId)).filter(mayAnswer)
  } catch (error) {
    console.error(`Could not find the same-requirement items for ${answeredItemId}:`, error)
    return out
  }
  if (linked.length === 0) return out

  let unanswered: string[] = []
  try {
    const { data: answered, error } = await supabase.from('Audit_Result').select('itemId, result').eq('projectId', projectId).eq('userId', userId).in('itemId', linked)
    if (error) throw error
    const rows = (answered ?? []) as { itemId: string; result: ChecklistItemStatus }[]
    const has = new Set(rows.map((r) => r.itemId))
    unanswered = linked.filter((id) => !has.has(id))
    // When the other linked items already disagree with this answer, an empty item is left for the auditor to decide.
    const disagrees = !!newResult && rows.some((r) => r.result !== 'not_started' && r.result !== 'needs_review' && r.result !== newResult)
    // Copying an answer with its findings and photos is the slower path, so it only runs for items without an answer.
    if (unanswered.length > 0 && !disagrees) {
      out.push(...await acceptSuggestions(projectId, userId, unanswered, { sourceItemId: answeredItemId }))
    }
  } catch (error) {
    console.error(`Could not fill in the same-requirement items for ${answeredItemId}:`, error)
  }
  if (newResult) {
    try {
      out.push(...await followLinkedAnswers(projectId, userId, answeredItemId, newResult, previousResult, linked.filter((id) => !unanswered.includes(id))))
    } catch (error) {
      console.error(`Could not update the same-requirement items for ${answeredItemId}:`, error)
    }
  }
  return out
}

/**
 * Catches up a project: every same-requirement item whose linked item was answered in this project, before items
 * were filled in on their own, gets that answer now. Items that already have an answer, and suggestions the
 * auditor dismissed, are left alone.
 */
export async function fillInAllSameRequirement(projectId: string, userId: string): Promise<AcceptedAnswer[]> {
  const targets = (await fetchProjectSuggestions(projectId, userId))
    .filter((s) => s.relation === 'equivalent' && s.sourceProjectId === projectId)
    .map((s) => s.itemId)
  if (targets.length === 0) return []
  return acceptSuggestions(projectId, userId, targets, {})
}
