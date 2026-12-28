// Builders for evidence tests. Not imported by app code.
import type { AppSetupResponse, AuditOffer, AuditView, DecisionView, ItemPlaceView, PageView, RunView, SuggestionView, TestAccountView } from './types'

/** An item that can be checked on public pages and needs nothing. */
export const makeItemPlace = (overrides: Partial<ItemPlaceView> = {}): ItemPlaceView => ({ group: 'public', part: 'help', why: 'A help page says it.', lock: null, missing: [], ...overrides })

export function makeRun(overrides: Partial<RunView> = {}): RunView {
  return {
    id: 'run-1',
    projectId: 'p1',
    startedBy: 'u1',
    status: 'completed',
    capturedInRunId: 'run-1',
    scope: 'all',
    unassessedCategories: [],
    categoriesTotal: 4,
    categoriesDone: 4,
    pagesTotal: 3,
    pagesDone: 3,
    tokensUsed: 1000,
    model: 'm',
    promptVersion: 'evidence-v1',
    source: 'pages',
    kind: 'check',
    audit: null,
    checkedItemIds: [],
    uncheckedItemIds: [],
    currentItemId: null,
    currentStep: 0,
    error: null,
    createdAt: '2026-11-04T09:00:00.000Z',
    startedAt: '2026-11-04T09:00:01.000Z',
    finishedAt: '2026-11-04T09:05:00.000Z',
    ...overrides,
  }
}

/** An audit of 122 items that is under way. */
export function makeAudit(overrides: Partial<RunView> = {}, audit: Partial<AuditView> = {}): RunView {
  return makeRun({
    source: 'app',
    kind: 'audit',
    status: 'assessing',
    finishedAt: null,
    categoriesDone: 48,
    categoriesTotal: 122,
    audit: { answered: 31, filled: 20, waiting: 17, continuesAt: null, stopping: false, ...audit },
    ...overrides,
  })
}

export function makeAuditOffer(overrides: Partial<AuditOffer> = {}): AuditOffer {
  return { ready: true, reason: null, items: 122, unfinished: 0, estimate: { low: 5, high: 13 }, limitUsd: 15, from: null, ...overrides }
}

export function makePage(overrides: Partial<PageView> = {}): PageView {
  return {
    id: 'pg-1',
    url: 'https://example.com/',
    finalUrl: null,
    httpStatus: 200,
    accessStatus: 'ok',
    accessDetail: null,
    title: 'Home',
    hasScreenshot: true,
    capturedAt: '2026-11-04T09:01:00.000Z',
    ...overrides,
  }
}

export function makeSuggestion(overrides: Partial<SuggestionView> = {}): SuggestionView {
  return {
    id: 's-1',
    runId: 'run-1',
    projectId: 'p1',
    itemId: 'item-1',
    source: 'pages',
    suggestedResult: 'yes',
    reason: 'Because.',
    confidence: 'high',
    flags: [],
    quotes: [],
    commitSha: null,
    hasCode: false,
    ...overrides,
  }
}

export function makeAccount(overrides: Partial<TestAccountView> = {}): TestAccountView {
  return {
    id: 'a1',
    label: 'Teen 15',
    ageGroup: 'under_18',
    age: 15,
    loginName: 'teen.login@example.test',
    handles: [],
    untouched: false,
    hasPassword: true,
    connection: 'connected',
    connectionNote: null,
    connectionCheckedAt: '2026-12-26T09:00:00.000Z',
    updatedAt: '2026-11-04T09:00:00.000Z',
    ...overrides,
  }
}

/** A project's own set-up with one connected account. */
export function makeAppSetup(overrides: Partial<AppSetupResponse> = {}): AppSetupResponse {
  return {
    app: { appUrl: 'https://app.example', loginDomains: [], updatedAt: '2026-11-04T09:00:00.000Z' },
    accounts: [makeAccount()],
    sharedFrom: null,
    secretKeyConfigured: true,
    screens: { count: 84, savedAt: '2026-12-26T09:00:00.000Z' },
    saving: false,
    savingProblem: null,
    ...overrides,
  }
}

export function makeDecision(overrides: Partial<DecisionView> = {}): DecisionView {
  return {
    id: 'd-1',
    suggestionId: 's-1',
    itemId: 'item-1',
    userId: 'u1',
    decision: 'accepted',
    finalResult: 'compliant',
    overrideReason: null,
    origin: 'card',
    decidedAt: '2026-11-04T10:00:00.000Z',
    suggestedResult: 'yes',
    ...overrides,
  }
}
