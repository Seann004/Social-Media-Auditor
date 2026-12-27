import { answer, P, PG, PI1, U } from './coreWorld.js'
import { tables, type Row } from '../helpers/fakeSupabase.js'

/** What the AI wrote with an answer it filled in, and its picture. */
export const AI_REASON = 'The account page says "Private account: on".'
export const AI_PICTURE = { url: 'https://store.test/a.png', name: 'AI evidence a.png' }

/** The AI's decision on an item of the open project, held for nobody. */
export function autoFill(itemId = PI1, over: Row = {}): Row {
  return { id: `d-${itemId}`, suggestionId: 's1', projectId: P, itemId, userId: null, decision: 'accepted', finalResult: 'compliant', origin: 'auto_fill', decidedAt: '2026-12-26T10:00:00.000Z', ...over }
}

/** The AI's answer itself, held in the head auditor's name. */
export function heldAnswer(itemId = PI1, over: Row = {}): Row {
  return { ...answer(P, itemId, U.head, 'compliant'), resultId: `ai-${itemId}`, guidelineId: PG, notes: null, findings: AI_REASON, evidenceImages: [AI_PICTURE], ...over }
}

/** An item of the open project that the AI filled in: its decision and its answer. */
export function fillIn(itemId = PI1, over: Row = {}): void {
  ;(tables.AI_Suggestion_Decision ??= []).push(autoFill(itemId))
  tables.Audit_Result.push(heldAnswer(itemId, over))
}
