import { vi } from 'vitest'
import type { VerifyClaim } from '../../src/features/evidence/claimCheck.js'
import type { AssessedItem, AssessInput, AssessItem, AssessOutput } from '../../src/features/evidence/assess.js'
import { createMemoryAppRepository } from '../../src/features/evidence/memoryAppRepository.js'
import { createMemoryRepository } from '../../src/features/evidence/memoryRepository.js'
import type { ResolvedDeps, RunCtx } from '../../src/features/evidence/runnerShared.js'
import type { EvidenceRun } from '../../src/features/evidence/types.js'
import { PROJECT_ID } from './appWorld.js'
import { askingJudge } from './mapAi.js'
import { fakeAudit, item } from './runnerWorld.js'

/** Judging without the app: memory stores, a stand-in AI, and a browser that must never be opened. */
export interface JudgeKit {
  repo: ReturnType<typeof createMemoryRepository>
  appRepo: ReturnType<typeof createMemoryAppRepository>
  run: EvidenceRun
  ctx: RunCtx
  /** What the AI was asked. */
  asked: AssessInput[]
  /** The AI's answer; may throw, as a failing AI would. */
  judge: { current: (input: AssessInput) => AssessOutput }
  /** The second check of a yes or no. Null: switched off. */
  secondCheck: { current: VerifyClaim | null }
  browser: ReturnType<typeof vi.fn>
}

export const PRIVATE_ITEM: AssessItem = item('i1', 'Privacy', 'Can a teenager make the account private?')
export const PRIVATE_TEXT = 'Private account: only approved followers can see your posts.'

/** The AI's answer to the item: "yes" from the first passage that holds PRIVATE_TEXT, unless told otherwise. */
export const answering =
  (over: Partial<AssessedItem> = {}, quoted: readonly string[] = [PRIVATE_TEXT]) =>
  (input: AssessInput): AssessOutput => ({
    results: input.items.map(({ id }) => ({
      itemId: id,
      suggestedResult: 'yes',
      reason: 'The privacy settings offer a private account.',
      quotes: quoted.map((text) => ({ passageId: input.passages.find((p) => p.text.includes(text))?.id ?? input.passages[0]?.id ?? null, text })),
      evidenceSufficient: true,
      conflicting: false,
      webAssessable: true,
      confidence: 'high',
      notFoundAfterSearch: false,
      ...over,
    })),
    missingItemIds: [],
    tokensUsed: 100,
  })

export async function createJudgeKit(items: AssessItem[] = [PRIVATE_ITEM]): Promise<JudgeKit> {
  const repo = createMemoryRepository()
  const appRepo = createMemoryAppRepository()
  const run = await repo.createRun({ projectId: PROJECT_ID, startedBy: 'u1', scope: 'all', source: 'app' })
  const asked: AssessInput[] = []
  const judge: JudgeKit['judge'] = { current: answering() }
  const secondCheck: JudgeKit['secondCheck'] = { current: async () => ({ supported: true, tokensUsed: 10 }) }
  const browser = vi.fn(async (): Promise<never> => {
    throw new Error('judging must never open a browser')
  })
  const assessBatch: ResolvedDeps['assessBatch'] = async (input) => {
    asked.push(input)
    return judge.current(input)
  }
  const deps: ResolvedDeps = {
    repo,
    screenshots: repo,
    audit: fakeAudit(items),
    guard: { check: async () => ({ allowed: true }) },
    apiKey: 'gsk_test_secret_key',
    model: 'test-model',
    browserProvider: browser,
    capture: async () => undefined,
    highlights: async () => new Map(),
    assessBatch,
    app: {
      appRepo,
      secretKey: null,
      askMap: askingJudge(() => items, assessBatch),
      get verifyClaim() {
        return secondCheck.current
      },
    },
    code: null,
    embedder: null,
    retryDelaysMs: [0, 0, 0],
    queue: null,
    now: Date.now,
  }
  const ctx: RunCtx = { run, deps, signal: new AbortController().signal, robots: null, browser, stopRequested: () => false }
  return { repo, appRepo, run, ctx, asked, judge, secondCheck, browser }
}
