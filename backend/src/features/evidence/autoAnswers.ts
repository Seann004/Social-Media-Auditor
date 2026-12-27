/**
 * Filling in the answers that a whole-checklist audit can prove. They are held in the head auditor's name and marked as the AI's
 * until an auditor keeps or changes them. An item that has anything of a person's is never touched.
 */
import type { AnswerRow, AuditData } from './auditData.js'
import { LOCKED_SUBMISSION_STATUSES } from './config.js'
import { signEvidence } from './decisions.js'
import type { EvidenceRepository, ScreenshotStore } from './repository.js'
import { toAnswerStatus, type Decision, type Suggestion } from './types.js'

export type FillPlan =
  /** `decisionToo` is false when the server stopped between the decision and the answer. */
  | { kind: 'fill'; decisionToo: boolean; replacing: { findings: string | null } | null }
  | { kind: 'withdraw'; findings: string | null }

export interface FillDeps {
  repo: EvidenceRepository
  audit: Pick<AuditData, 'listAnswers' | 'fillAnswer' | 'withdrawFill' | 'listChecklistItems' | 'getProjectInfo' | 'getSubmissionStatus'>
  screenshots: ScreenshotStore
}

export interface FillInput {
  projectId: string
  suggestions: readonly Suggestion[]
  /** The items whose answer is proven. */
  proven: ReadonlySet<string>
}

const isMarkOf = (suggestion: Suggestion) => (d: Decision): boolean => d.origin === 'auto_fill' && d.suggestionId === suggestion.id

const isHeldFor = (suggestion: Suggestion, rows: readonly AnswerRow[]): boolean =>
  suggestion.suggestedResult !== null && rows.some((r) => r.filledByAi && r.result === toAnswerStatus(suggestion.suggestedResult!) && r.findings === suggestion.reason)

/** What to do with an item's answer. `rows` and `decisions`: those of that item only. Null: leave everything as it is. */
export function mayFill(suggestion: Suggestion, proven: boolean, rows: readonly AnswerRow[], decisions: readonly Decision[]): FillPlan | null {
  if (suggestion.suggestedResult === null) return null
  if (decisions.some((d) => d.origin !== 'auto_fill') || rows.some((r) => !r.filledByAi)) return null
  const held = rows.at(0)
  if (!proven || suggestion.flags.length > 0) {
    const isAnother = held !== undefined && held.result !== toAnswerStatus(suggestion.suggestedResult)
    return isAnother ? { kind: 'withdraw', findings: held.findings } : null
  }
  const isMarked = decisions.some(isMarkOf(suggestion))
  if (isMarked && isHeldFor(suggestion, rows)) return null
  return { kind: 'fill', decisionToo: !isMarked, replacing: held === undefined ? null : { findings: held.findings } }
}

interface Seen {
  rows: AnswerRow[]
  decisions: Decision[]
}

/** The project's answers and decisions at this moment. Null when nothing may be written: it is submitted, or gone. */
async function look({ repo, audit }: FillDeps, projectId: string): Promise<Seen | null> {
  const submission = await audit.getSubmissionStatus(projectId)
  if (submission === null || LOCKED_SUBMISSION_STATUSES.includes(submission)) return null
  return { rows: await audit.listAnswers(projectId), decisions: await repo.listDecisions(projectId) }
}

const ofItem = ({ rows, decisions }: Seen, itemId: string): Seen => ({ rows: rows.filter((r) => r.itemId === itemId), decisions: decisions.filter((d) => d.itemId === itemId) })

interface Place {
  holderId: string
  guidelineOf: ReadonlyMap<string, string>
}

async function placeOf({ audit }: FillDeps, projectId: string): Promise<Place | null> {
  const holderId = (await audit.getProjectInfo(projectId))?.headAuditorId ?? null
  if (holderId === null) return null
  return { holderId, guidelineOf: new Map((await audit.listChecklistItems(projectId)).map((i) => [i.id, i.guidelineId])) }
}

/** Carries the plan out. True when the AI's answer stands on the item afterwards. */
async function carryOut(deps: FillDeps, { holderId, guidelineOf }: Place, suggestion: Suggestion, plan: FillPlan): Promise<boolean> {
  const { repo, audit } = deps
  const { id, projectId, itemId, reason, suggestedResult } = suggestion
  if (plan.kind === 'withdraw') {
    await audit.withdrawFill({ projectId, itemId, holderId, findings: plan.findings })
    return false
  }
  const guidelineId = guidelineOf.get(itemId)
  if (guidelineId === undefined || suggestedResult === null) return false
  const result = toAnswerStatus(suggestedResult)
  const decide = (origin: 'auto_fill' | 'auto_match') =>
    repo.addDecision({ suggestionId: id, projectId, itemId, userId: null, decision: 'accepted', finalResult: result, overrideReason: null, origin })

  const images = await signEvidence(suggestion, deps)
  // The mark comes first: an answer that nobody could tell from a person's must never exist.
  if (plan.decisionToo) await decide('auto_fill')
  if (await audit.fillAnswer({ projectId, itemId, guidelineId, holderId, result, findings: reason, images, replacing: plan.replacing })) return true

  // A person answered at that very moment, and theirs stays. The same answer counts as theirs, not as the AI's.
  const theirs = (await audit.listAnswers(projectId)).filter((r) => r.itemId === itemId)
  if (theirs.length > 0 && theirs.every((r) => !r.filledByAi && r.result === result)) await decide('auto_match')
  return false
}

/**
 * Fills in the proven answers among these suggestions, and takes back an earlier one of the AI's that a newer answer contradicts.
 * Gives the items on which the AI's answer stands now. It never throws: what can't be written is logged, and tried again by the
 * audit's next turn or its end.
 */
export async function fillProvenAnswers(deps: FillDeps, { projectId, suggestions, proven }: FillInput): Promise<string[]> {
  let standing: string[] = []
  let seen: Seen | null = null
  let place: Place | null = null
  for (const suggestion of suggestions) {
    if (suggestion.suggestedResult === null) continue
    const { itemId } = suggestion
    try {
      seen ??= await look(deps, projectId)
      if (seen === null) return standing
      const { rows, decisions } = ofItem(seen, itemId)
      const plan = mayFill(suggestion, proven.has(itemId), rows, decisions)
      if (plan === null) {
        if (proven.has(itemId) && isHeldFor(suggestion, rows)) standing = [...standing, itemId]
        continue
      }
      place ??= await placeOf(deps, projectId)
      if (place === null) return standing
      if (await carryOut(deps, place, suggestion, plan)) standing = [...standing, itemId]
    } catch (err) {
      console.error(`[evidence] Could not fill in the answer to item ${itemId}:`, err instanceof Error ? err.message : 'unknown error')
    }
    // Writing took a while: whoever answered meanwhile is seen before the next one.
    seen = null
  }
  return standing
}
