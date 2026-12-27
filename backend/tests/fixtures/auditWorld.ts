import { vi, type Mock } from 'vitest'
import type { StepPrompt } from '../../src/features/evidence/appAgent.js'
import { auditStateOf } from '../../src/features/evidence/appAuditPlan.js'
import { createSignInStore } from '../../src/features/evidence/appSignIn.js'
import { openSignInWindow, type SignInWindow } from '../../src/features/evidence/appSignInLive.js'
import type { AppAction, TestAccount } from '../../src/features/evidence/appTypes.js'
import type { AssessInput, AssessItem, AssessOutput } from '../../src/features/evidence/assess.js'
import type { VerifyClaim } from '../../src/features/evidence/claimCheck.js'
import { createEvidenceNotices } from '../../src/features/evidence/evidenceNotices.js'
import type { classifyItemKinds, ItemKindAnswer } from '../../src/features/evidence/itemKinds.js'
import type { NewRun, RunPatch } from '../../src/features/evidence/repository.js'
import { abandonRun, runEvidenceJob } from '../../src/features/evidence/runner.js'
import type { RunnerDeps } from '../../src/features/evidence/runnerShared.js'
import { createRunKeeper } from '../../src/features/evidence/runResume.js'
import type { EvidenceRun, SuggestedResult, Suggestion } from '../../src/features/evidence/types.js'
import { createNotifier } from '../../src/features/notifications/notifier.js'
import { createAnswerBook, type AnswerBook } from './answerBook.js'
import { createMemoryNotifications } from '../helpers/memoryNotifications.js'
import { createAppRunKit, type AppRunKit } from './appRunWorld.js'
import { PROJECT_ID, startAppWorld, type AppWorld, type AppWorldOptions } from './appWorld.js'
import { openPath } from './checkWorld.js'
import { connectAccount } from './connectedAccounts.js'
import type { ScriptEntry } from './fakeAgent.js'
import { item } from './runnerWorld.js'
import { finishedSaving, savePages } from './savedScreens.js'

/** The practice app with its screens saved, and audits of a short checklist that a server works on turn by turn, with a stand-in AI. */

export const POSTS = item('posts', 'Privacy', 'Can a teenager choose who sees their posts?')
export const ACTIVITY = item('activity', 'Privacy', 'Can a teenager hide their activity status?')
export const WORDS = item('words', 'Safety', 'Can a teenager hide posts that contain certain words?')
export const RECORDS: AssessItem = { ...item('records', 'Safety', 'Does the provider review its safety settings every year?'), evidenceSource: 'documents' }
export const FAMILY = item('family', 'Family', 'Can a parent account be paired with a teen account?')
export const LIMIT = item('limit', 'Family', 'Can a teenager set a daily time limit?')

/** Three are on the saved screens, one needs documents, and two show only in the app. */
export const SIX_ITEMS: AssessItem[] = [POSTS, ACTIVITY, WORDS, RECORDS, FAMILY, LIMIT]

/** The page of the practice app that answers an item, and its sentence. */
export const PROOF: Record<string, { at: string; text: string }> = {
  posts: { at: '/settings/privacy', text: 'Who can see your posts' },
  activity: { at: '/settings', text: 'Show activity status' },
  words: { at: '/filters', text: 'Hide posts that contain words you choose.' },
  family: { at: '/family', text: 'Pair a parent account with a teen account.' },
  limit: { at: '/settings/screen-time', text: 'Daily limit: set a time limit for this account.' },
}
/** What the AI says of an item that it finds on no page. */
const UNSEEN = 'None of these screens shows it.'
/** How the answer to such an item begins. */
export const NOT_SHOWN = `The saved pages don't settle this. ${UNSEEN}`

export const SERVER = 'local:test-kit'
export const STARTER = 'u2'
export const HEAD = 'u1'
export const MINUTE = 60_000
export const DAY = 86_400_000
/** What a judgement and its second check cost here. */
export const JUDGE_TOKENS = 100
export const CHECK_TOKENS = 10
export const SORT_TOKENS = 5

const GONE = 'the server is gone'
/** Longer than the keeper lets a run be silent. */
const SILENCE_MS = 3 * MINUTE
const MOST_TURNS = 20
/** More steps than all the visits of a test for one item take. */
const MOST_STEPS = 100

/** One call that a server makes to something outside it. */
export interface Call {
  on: 'repo' | 'appRepo' | 'audit' | 'people' | 'ai'
  name: string
  args: readonly unknown[]
}

/** A store or service as seen by a server that may die: `meets` throws for each call from then on. */
function seenBy<T extends object>(meets: (call: Call) => void, on: Call['on'], target: T): T {
  return new Proxy(target, {
    get(real, name) {
      const found: unknown = Reflect.get(real, name)
      if (typeof found !== 'function') return found
      return async (...args: unknown[]): Promise<unknown> => {
        meets({ on, name: String(name), args })
        return Reflect.apply(found, real, args)
      }
    },
  })
}

/** Which change of the run the call writes, or null when it is another call. */
export const patchOf = ({ on, name, args }: Call): RunPatch | null => (on === 'repo' && name === 'updateRun' ? (args[1] as RunPatch) : null)

/** The AI's answer to an item: "yes" with the sentence that shows it, when that is among what it was given. */
export function judgedByProof({ items: [{ id }], passages }: AssessInput): AssessOutput {
  const text = PROOF[id]?.text
  const shown = text === undefined ? undefined : passages.find((p) => p.text.includes(text))
  const answer = { itemId: id, conflicting: false, webAssessable: true, notFoundAfterSearch: false }
  return {
    results: [
      shown === undefined || text === undefined
        ? { ...answer, suggestedResult: null, reason: UNSEEN, quotes: [], evidenceSufficient: false, confidence: 'medium' }
        : { ...answer, suggestedResult: 'yes', reason: `The app says so for ${id}.`, quotes: [{ passageId: shown.id, text }], evidenceSufficient: true, confidence: 'high' },
    ],
    missingItemIds: [],
    tokensUsed: JUDGE_TOKENS,
  }
}

/** Every visit for an item, however many: as the first of these accounts that can be used, it opens the page and then finishes. */
export function lookAt(path: string, ...labels: string[]): ScriptEntry[] {
  const isFree = (p: StepPrompt, label: string): boolean => p.accounts.some((a) => a.label === label && !a.session.startsWith('unusable'))
  const next = (p: StepPrompt): AppAction => {
    const account = labels.find((label) => isFree(p, label)) ?? 'Teen 15'
    if (p.currentAccount !== account) return { type: 'switch_account', account }
    return p.view !== null && new URL(p.view.url).pathname === path ? { type: 'finish', observations: 'Seen.', evidenceSteps: [] } : openPath(path)
  }
  return Array.from({ length: MOST_STEPS }, () => next)
}

export interface AuditWorldOptions extends AppWorldOptions {
  items?: AssessItem[]
  /** The accounts that are connected. Default: the teenager's alone. */
  connected?: readonly ('teen' | 'adult')[]
  /** The items whose pages were saved before, as the teenager sees them. Null: the app's screens were never saved. */
  saved?: readonly AssessItem[] | null
}

export interface TurnOptions {
  /** The server dies at the first call this is true for: that one and all after it fail. */
  diesAt?: (call: Call) => boolean
  deps?: Partial<RunnerDeps>
}

export interface AuditWorld {
  world: AppWorld
  kit: AppRunKit
  submission: { current: string | null }
  /** The project's answers, held as the audit tables hold them. */
  book: AnswerBook
  /** Where the AI is sure that an item shows, by item id. An item without an entry gets no answer. */
  kinds: { current: Record<string, Pick<ItemKindAnswer, 'kind'> & Partial<ItemKindAnswer>> }
  sortItems: Mock<typeof classifyItemKinds>
  verifyClaim: Mock<VerifyClaim>
  /** How many other runs wait for this server, and the runs that were lined up again. */
  queue: { waiting: number; lined: string[] }
  /** Moves this server's clock. */
  passes(ms: number): void
  now(): number
  newAudit(over?: Partial<NewRun>): Promise<EvidenceRun>
  /** The server's work on the run when it is its turn. Gives the run as stored afterwards. */
  turn(run: Pick<EvidenceRun, 'id'>, options?: TurnOptions): Promise<EvidenceRun>
  /** Time passes and the server's keeper looks: the runs it takes up again. */
  later(ms: number): Promise<string[]>
  /** The server that was gone is back, and goes on with the run for one turn. */
  backAgain(run: Pick<EvidenceRun, 'id'>, options?: TurnOptions): Promise<EvidenceRun>
  /** The server goes on with the run, turn by turn, until it is over. */
  finish(run: Pick<EvidenceRun, 'id'>): Promise<EvidenceRun>
  /** What a run writes with as this server does, for work outside a job. */
  deps(): RunnerDeps
  /** Who was told that an audit is over, and what. */
  notices(): { to: string; title: string; body: string }[]
  /** Everything the AI has cost so far. */
  tokensSpent(): number
  /** The items judged, in order, each time one was. */
  judgedItems(): string[]
  /** The items looked for in the app, in order, each time a visit began. */
  visits(run: Pick<EvidenceRun, 'id'>): Promise<string[]>
  /** The results stored for a run, by item. */
  answers(run: Pick<EvidenceRun, 'id'>): Promise<Record<string, SuggestedResult | null>>
  suggestionOf(run: Pick<EvidenceRun, 'id'>, itemId: string): Promise<Suggestion | undefined>
  /** A person starts signing the account in on the website, and hasn't finished. */
  signingIn(account: TestAccount): Promise<SignInWindow>
  /** A finished run from before, with one suggestion per item, each with a quote that was found. */
  earlierRun(results: Record<string, SuggestedResult>, patch?: RunPatch): Promise<EvidenceRun>
  /** The teenager's account is private from the start: false while a visit has changed that. */
  isAccountAsBefore(): boolean
  close(): Promise<void>
}

export async function createAuditWorld({ items = SIX_ITEMS, connected = ['teen'], saved = [POSTS, ACTIVITY, WORDS], ...options }: AuditWorldOptions = {}): Promise<AuditWorld> {
  const world = await startAppWorld(options)
  const kit = await createAppRunKit(world, items)
  const { repo, appRepo, audit } = kit
  const source = await appRepo.saveAppSource(PROJECT_ID, { appUrl: `${world.social.url}/landing`, loginDomains: [] }, null)
  for (const who of connected) await connectAccount(world, appRepo, world[who])
  if (saved !== null) {
    const saving = await finishedSaving(kit, { app: source, who: [world.teen] })
    await savePages(kit, saving.id, world.teen, saved.map(({ id }) => ({ at: `${world.social.url}${PROOF[id].at}`, texts: [PROOF[id].text] })))
  }

  const submission: AuditWorld['submission'] = { current: 'not_submitted' }
  audit.getSubmissionStatus = (async () => submission.current) as typeof audit.getSubmissionStatus
  const book = createAnswerBook(repo, HEAD)
  audit.listAnswers = async (id) => [...audit.answers, ...(await book.listAnswers(id))]
  audit.fillAnswer = async (input) => !audit.answers.some((a) => a.itemId === input.itemId) && book.fillAnswer(input)
  audit.withdrawFill = (input) => book.withdrawFill(input)
  kit.judge.current = judgedByProof
  kit.scripts.family = lookAt(PROOF.family.at)
  kit.scripts.limit = lookAt(PROOF.limit.at)
  const kinds: AuditWorld['kinds'] = { current: {} }
  const sortItems: AuditWorld['sortItems'] = vi.fn(async (asked) => ({
    answers: new Map(asked.flatMap(({ id }) => (kinds.current[id] === undefined ? [] : [[id, { reason: 'It says so.', confidence: 'high', ...kinds.current[id] }] as const]))),
    tokens: SORT_TOKENS,
    failedCalls: 0,
    stoppedByCap: false,
  }))
  const verifyClaim: AuditWorld['verifyClaim'] = vi.fn(async () => ({ supported: true, tokensUsed: CHECK_TOKENS }))

  let shift = 0
  const now = (): number => Date.now() + shift
  const queue: AuditWorld['queue'] = { waiting: 0, lined: [] }
  const people = createMemoryNotifications([], [HEAD, STARTER].map((userId) => ({ userId, userName: userId, userEmail: `${userId}@example.test` })))

  /** Everything the server's work on a run reaches, through `meets`. */
  function serverDeps(meets: (call: Call) => void): RunnerDeps {
    const store = seenBy(meets, 'repo', repo)
    const appStore = seenBy(meets, 'appRepo', appRepo)
    const auditData = seenBy(meets, 'audit', audit)
    const notified = seenBy(meets, 'people', people.repo)
    const ai = seenBy(meets, 'ai', { askMap: kit.deps.app!.askMap!, decideStep: kit.deps.app!.decideStep!, verifyClaim, sortItems })
    const notices = createEvidenceNotices({ notifier: createNotifier({ repo: notified, mailer: null, appUrl: 'https://audits.example.test' }), people: notified, audit: auditData, appRepo: appStore })
    return {
      ...kit.deps,
      repo: store,
      screenshots: store,
      audit: auditData,
      server: SERVER,
      now,
      queue: { enqueue: (id) => void queue.lined.push(id), waitingCount: () => queue.waiting },
      app: { ...kit.deps.app!, appRepo: appStore, askMap: ai.askMap, decideStep: ai.decideStep, verifyClaim: ai.verifyClaim, sortItems: ai.sortItems, autoSignIn: true, secondLookMs: 0, notices },
    }
  }

  const stored = async ({ id }: Pick<EvidenceRun, 'id'>): Promise<EvidenceRun> => {
    const run = await repo.getRun(id)
    if (run === null) throw new Error('the run disappeared')
    return run
  }

  async function turn(run: Pick<EvidenceRun, 'id'>, { diesAt, deps }: TurnOptions = {}): Promise<EvidenceRun> {
    let isGone = false
    const meets = (call: Call): void => {
      isGone ||= diesAt?.(call) === true
      if (isGone) throw new Error(GONE)
    }
    await runEvidenceJob(run.id, { ...serverDeps(meets), ...deps })
    return stored(run)
  }

  async function later(ms: number): Promise<string[]> {
    shift += ms
    let taken: string[] = []
    const keeper = createRunKeeper({ repo, queue: { enqueue: (id) => void (taken = [...taken, id]), known: () => [] }, server: SERVER, onLost: abandonRun, now })
    await keeper.look()
    return taken
  }

  async function backAgain(run: Pick<EvidenceRun, 'id'>, options?: TurnOptions): Promise<EvidenceRun> {
    const taken = await later(SILENCE_MS)
    if (!taken.includes(run.id)) throw new Error('the keeper did not take the run up again')
    return turn(run, options)
  }

  async function finish(given: Pick<EvidenceRun, 'id'>): Promise<EvidenceRun> {
    let run = await stored(given)
    for (let turns = 0; run.finishedAt === null; turns += 1) {
      if (turns >= MOST_TURNS) throw new Error(`the audit isn't over after ${MOST_TURNS} turns: ${JSON.stringify(auditStateOf(run))}`)
      if (run.status === 'queued' && run.resumeAfter === null) run = await turn(run)
      else {
        const wait = run.resumeAfter === null ? 0 : Math.max(0, Date.parse(run.resumeAfter) - now())
        shift += wait
        run = await backAgain(run)
      }
    }
    return run
  }

  return {
    world,
    kit,
    submission,
    book,
    kinds,
    sortItems,
    verifyClaim,
    queue,
    passes: (ms) => {
      shift += ms
    },
    now,
    newAudit: (over = {}) =>
      repo.createRun({ projectId: PROJECT_ID, startedBy: STARTER, scope: 'all', source: 'app', kind: 'audit', server: SERVER, checkedItemIds: items.map((i) => i.id), ...over }),
    turn,
    later,
    backAgain,
    finish,
    deps: () => serverDeps(() => undefined),
    notices: () => [...people.rows.values()].filter((n) => n.kind === 'audit_finished').map(({ userId, title, body }) => ({ to: userId, title, body })),
    tokensSpent: () => kit.aiCalls.reduce((sum, call) => sum + call.tokens, 0) + verifyClaim.mock.calls.length * CHECK_TOKENS + sortItems.mock.calls.length * SORT_TOKENS,
    judgedItems: () => kit.judged.map((asked) => asked.items[0].id),
    // The steps of an item are numbered by themselves, so only their times tell in which order the visits were made.
    visits: async (run) =>
      (await appRepo.listSteps(run.id))
        .filter((s) => s.action.type === 'switch_account')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((s) => s.itemId ?? ''),
    answers: async (run) => Object.fromEntries((await repo.listSuggestions(run.id)).map((s) => [s.itemId, s.suggestedResult])),
    suggestionOf: async (run, itemId) => (await repo.listSuggestions(run.id)).find((s) => s.itemId === itemId),
    signingIn: async (account) =>
      openSignInWindow({
        projectId: PROJECT_ID,
        account,
        app: source,
        browser: world.browser,
        baseGuard: world.baseGuard,
        secretKey: world.secretKey,
        signIns: createSignInStore({ repo: appRepo, key: world.secretKey, projectId: PROJECT_ID, app: source }),
        confirm: async (signIn) => ({ state: 'connected', note: null, signIn }),
        onConnected: async () => undefined,
      }),
    async earlierRun(results, patch = {}) {
      const run = await repo.createRun({ projectId: PROJECT_ID, startedBy: STARTER, scope: 'all', source: 'app', checkedItemIds: Object.keys(results) })
      for (const [itemId, suggestedResult] of Object.entries(results)) {
        await repo.addSuggestion({
          runId: run.id,
          projectId: PROJECT_ID,
          itemId,
          suggestedResult,
          reason: `Found before for ${itemId}.`,
          confidence: 'high',
          flags: [],
          passageIdsSent: [],
          source: 'app',
          quotes: [{ passageId: null, pageId: null, quoteText: `Seen before for ${itemId}`, verified: true, highlightScreenshotPath: null }],
        })
      }
      return repo.updateRun(run.id, { status: 'completed', finishedAt: new Date().toISOString(), ...patch })
    },
    isAccountAsBefore: () => world.social.state().privateAccount.teen15 === true,
    close: () => world.close(),
  }
}
