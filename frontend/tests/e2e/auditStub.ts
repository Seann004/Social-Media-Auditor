// A stand-in for the audit of a whole checklist: its offer, starting it and stopping it.
// Shapes follow src/features/evidence/types.ts.
import type { Route } from '@playwright/test'

type Json = Record<string, unknown>

export const auditOffer = (over: Json = {}): Json => ({
  ready: true,
  reason: null,
  items: 122,
  unfinished: 0,
  estimate: { low: 5, high: 13 },
  limitUsd: 15,
  from: null,
  ...over,
})

export const auditRun = (over: Json = {}, audit: Json = {}): Json => ({
  id: 'audit-1',
  projectId: 'p1',
  startedBy: 'u-aud',
  status: 'assessing',
  capturedInRunId: 'audit-1',
  scope: 'all',
  unassessedCategories: [],
  categoriesTotal: 122,
  categoriesDone: 48,
  pagesTotal: 0,
  pagesDone: 0,
  tokensUsed: 1200,
  model: 'e2e-model',
  promptVersion: 'app-v1',
  source: 'app',
  kind: 'audit',
  audit: { answered: 31, filled: 20, waiting: 17, continuesAt: null, stopping: false, ...audit },
  checkedItemIds: [],
  uncheckedItemIds: [],
  currentItemId: null,
  currentStep: 0,
  error: null,
  createdAt: '2026-12-27T09:00:00.000Z',
  startedAt: '2026-12-27T09:00:01.000Z',
  finishedAt: null,
  ...over,
})

export interface AuditStub {
  /** The audit there is by now, for the latest run. */
  run(): Json | null
  /** Scopes of the audits started. */
  started: string[]
  /** Answers a request about the audit, or null when it is about something else. */
  handle(route: Route, method: string, path: string): Promise<void> | null
}

/** `seed.isOff`: the server has such audits switched off. `seed.run`: an audit that is there from the start. Stop marks it as being stopped, and nothing ends by itself. */
export function createAuditStub(seed: { run?: Json; offer?: Json; isOff?: boolean } = {}): AuditStub {
  let run = seed.run ?? null
  const json = (route: Route, body: unknown, status = 200): Promise<void> => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const stub: AuditStub = {
    run: () => run,
    started: [],
    handle(route, method, path) {
      if (seed.isOff && (path.endsWith('/audit-offer') || path.endsWith('/audits'))) return json(route, { error: 'Checking the whole checklist at once is switched off for now. Pick up to 5 items instead.' }, path.endsWith('/audits') ? 409 : 404)
      if (path.endsWith('/audit-offer')) return json(route, auditOffer(seed.offer))
      if (path.endsWith('/audits') && method === 'POST') {
        stub.started.push((route.request().postDataJSON() as { scope: string }).scope)
        run = auditRun()
        return json(route, { run }, 202)
      }
      if (/\/audits\/[^/]+\/stop$/.test(path)) {
        run = auditRun({}, { stopping: true })
        return json(route, {}, 202)
      }
      return null
    },
  }
  return stub
}
