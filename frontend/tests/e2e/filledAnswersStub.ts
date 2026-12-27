// A stand-in for what a finished whole-checklist audit leaves behind: its run, its suggestions with their proof, and the
// decisions on them. The answers themselves are held by coreStub. Shapes follow src/features/evidence/types.ts.
import type { Route } from '@playwright/test'
import { auditRun } from './auditStub'

type Json = Record<string, unknown>

export interface FilledItem {
  itemId: string
  result: 'compliant' | 'non_compliant'
  reason: string
  quote: string
}

export interface Decided {
  itemId: string
  result: string
  findings: string | null
}

const T = '2026-12-26T10:00:00.000Z'
const json = (route: Route, body: unknown, status = 200): Promise<void> => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
const suggested = (result: string): string => (result === 'compliant' ? 'yes' : 'no')

/** `onDecided` puts the answer where the project's answers are. */
export function createFilledAnswersStub(projectId: string, filled: readonly FilledItem[], userId: string, onDecided: (answer: Decided) => void) {
  const run = auditRun({ projectId, status: 'completed', categoriesTotal: 4, categoriesDone: 4, finishedAt: T }, { answered: filled.length, filled: filled.length, waiting: 0 })
  const decisions = new Map<string, Json>(filled.map((f) => [f.itemId, {
    id: `d-${f.itemId}`, suggestionId: `s-${f.itemId}`, itemId: f.itemId, userId: null, decision: 'accepted', finalResult: f.result,
    overrideReason: null, origin: 'auto_fill', decidedAt: T, suggestedResult: suggested(f.result),
  }]))
  const suggestions = filled.map((f) => ({
    id: `s-${f.itemId}`, itemId: f.itemId, suggestedResult: suggested(f.result), reason: f.reason, source: 'app', flags: [], hasCode: false, commitSha: null,
    quotes: [{ id: `q-${f.itemId}`, pageId: null, quoteText: f.quote, verified: true, pageUrl: null, pageTitle: 'Privacy settings', hasHighlight: false, pageHasScreenshot: false }],
  }))
  const posted: Json[] = []
  return {
    posted,
    /** Answers a request about the audit's results, or null when it is about something else. */
    handle(route: Route, method: string, path: string): Promise<void> | null {
      if (path.endsWith('/evidence-runs/latest')) return json(route, { run, pages: [] })
      if (path.endsWith('/ai-suggestions')) {
        return json(route, { run, suggestions, decisions: [...decisions.values()], filledItemIds: filled.map((f) => f.itemId) })
      }
      const match = /^\/suggestions\/s-(.+)\/decision$/.exec(path)
      const item = match && filled.find((f) => f.itemId === match[1])
      if (method !== 'POST' || !item) return null
      const body = route.request().postDataJSON() as Json
      posted.push(body)
      const result = String(body.finalResult ?? item.result)
      const findings = body.decision === 'accepted' ? item.reason : null
      const decision = { ...decisions.get(item.itemId), userId, decision: body.decision, finalResult: result, overrideReason: body.overrideReason ?? null, origin: body.origin }
      decisions.set(item.itemId, decision)
      onDecided({ itemId: item.itemId, result, findings })
      return json(route, { decision, answer: { itemId: item.itemId, status: result, findings, evidenceImages: [] } })
    },
  }
}
