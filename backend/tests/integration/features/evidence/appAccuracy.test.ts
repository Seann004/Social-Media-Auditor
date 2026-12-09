/**
 * The free scored set (accuracy, part 4a). Each known-answer item is checked in the fake social app by the worst-case AI:
 * it switches to the teen account and finishes at once, so only SafetyAudit's own help counts (signing in, the settings
 * sweep, the menu labels, the help pages). The judge is a recording fake. An item counts as reached when the passages
 * sent to the judge hold its deciding text. Help pages come one of three ways: found (the app links to a fake help site,
 * which SafetyAudit reads itself with no AI, nothing typed in), typed in (a finished pages run), or none. Each score is
 * printed, and must not fall below its floor.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadHelpPages, readHelpPages, type HelpPages } from '../../../../src/features/evidence/appHelpPages.js'
import { judgeItem } from '../../../../src/features/evidence/appJudge.js'
import type { AppAction } from '../../../../src/features/evidence/appTypes.js'
import type { AssessInput } from '../../../../src/features/evidence/assess.js'
import { closeBrowser, getBrowser } from '../../../../src/features/evidence/browser.js'
import { APP_MAX_HELP_PAGES } from '../../../../src/features/evidence/config.js'
import type { ResolvedDeps, RunCtx } from '../../../../src/features/evidence/runnerShared.js'
import { createUrlGuard } from '../../../../src/features/evidence/urlGuard.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, createMeter, RUN, type CheckKit } from '../../../fixtures/checkWorld.js'
import { startHelpSite, type HelpSite } from '../../../fixtures/helpSite.js'
import { KNOWN_ANSWERS, KNOWN_HELP_PAGES, type KnownAnswer } from '../../../fixtures/knownAnswers.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { fakeAudit } from '../../../fixtures/runnerWorld.js'

/** The scores first measured green (2026-12-09): 10 of 10 with help pages found or typed in, 8 of 10 without. A change that lowers one fails here. */
const FLOOR_WITH_HELP = 10
const FLOOR_WITHOUT_HELP = 8
type HelpMode = 'found' | 'typed' | 'none'
const FINISH: AppAction = { type: 'finish', observations: 'Nothing more to look at.', evidenceSteps: [] }
const WORST_CASE: AppAction[] = [{ type: 'switch_account', account: 'Teen 15' }, FINISH, FINISH]

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 20 })

let world: AppWorld
let kit: CheckKit
let help: HelpSite

beforeEach(async () => {
  help = await startHelpSite()
  world = await startAppWorld({ extraPrivateHosts: [help.host] })
  world.social.setMode({ settingsMenu: true, familyLink: true, postMenu: true, helpCentreUrl: `${help.url}/` })
  kit = createCheckKit(world)
})

afterEach(async () => {
  await kit.pool.closeAll()
  await world.close()
  await help.close()
})

afterAll(async () => {
  await closeBrowser()
})

async function seedTypedHelpPages(appRunId: string): Promise<HelpPages | undefined> {
  const run = await kit.repo.createRun({ projectId: RUN.projectId, startedBy: null, scope: 'all' })
  for (const help of KNOWN_HELP_PAGES) {
    const page = await kit.repo.addPage(run.id, {
      url: help.url, finalUrl: null, httpStatus: 200, accessStatus: 'ok', accessDetail: null, title: 'Help', text: help.text,
      accessibilitySnapshot: null, screenshotPath: null, contentHash: null,
    })
    await kit.repo.addPassages(page.id, [{ position: 1, kind: 'text', text: help.text }])
  }
  await kit.repo.updateRun(run.id, { status: 'completed' })
  return loadHelpPages(kit.repo, kit.appRepo, RUN.projectId, appRunId)
}

async function judgeCtx(sent: AssessInput[]): Promise<RunCtx> {
  const run = await kit.repo.createRun({ projectId: RUN.projectId, startedBy: null, scope: 'all', source: 'app' })
  const deps: ResolvedDeps = {
    repo: kit.repo,
    screenshots: kit.screenshots,
    audit: fakeAudit(KNOWN_ANSWERS.map((k) => k.item)),
    guard: createUrlGuard({ allowedPrivateHosts: [help.host] }),
    apiKey: 'gsk_test_key',
    model: 'test-model',
    browserProvider: getBrowser,
    capture: async () => undefined,
    highlights: async () => new Map(),
    assessBatch: async (input) => {
      sent.push(input)
      return { results: [], missingItemIds: input.items.map((i) => i.id), tokensUsed: 1 }
    },
    retryDelaysMs: [0],
    app: null,
    code: null,
  }
  return { run, deps, signal: new AbortController().signal, robots: null, browser: getBrowser }
}

/** What the run has read so far of the help pages the app links to, as the runner keeps it. */
interface HelpRead {
  read: Set<string>
  pagesLeft: number
}

/**
 * The help pages the judge gets for this item. Found: the help pages the check saw linked are read (with no AI) and stored
 * with the judge's run, as the runner does after each check. Typed: the pages run seeded before the scoring. None: no help.
 */
async function helpFor(mode: HelpMode, ctx: RunCtx, links: Parameters<typeof readHelpPages>[1]['links'], state: HelpRead, typed: HelpPages | undefined) {
  if (mode === 'none') return undefined
  if (mode === 'typed') return typed
  const result = await readHelpPages(ctx, { links, items: KNOWN_ANSWERS.map((k) => k.item), alreadyRead: state.read, pagesLeft: state.pagesLeft })
  result.started.forEach((url) => state.read.add(url))
  state.pagesLeft -= result.visited
  return loadHelpPages(kit.repo, kit.appRepo, RUN.projectId, ctx.run.id)
}

/** Checks the item with the worst-case AI, then gives what the judge was sent, as one text. */
async function reach(known: KnownAnswer, ctx: RunCtx, sent: AssessInput[], mode: HelpMode, state: HelpRead, typed: HelpPages | undefined): Promise<string> {
  const { outcome } = await kit.check(WORST_CASE, { item: known.item }, { autoSignIn: true, autoOpenSettings: true })
  const helpPages = await helpFor(mode, ctx, outcome.helpLinks, state, typed)
  await judgeItem(ctx, {
    item: known.item,
    platform: 'FixtureSocial',
    steps: [...outcome.steps],
    evidenceSteps: [],
    stoppedBy: outcome.stoppedBy,
    meter: createMeter(),
    highlighter: null,
    ...(helpPages === undefined ? {} : { helpPages }),
  })
  return (sent.at(-1)?.passages ?? []).map((p) => p.text).join('\n')
}

const LABEL: Record<HelpMode, string> = { found: 'help pages found in the app', typed: 'help pages typed in', none: 'no help pages' }

async function score(mode: HelpMode): Promise<string[]> {
  const sent: AssessInput[] = []
  const ctx = await judgeCtx(sent)
  const typed = mode === 'typed' ? await seedTypedHelpPages(ctx.run.id) : undefined
  const state: HelpRead = { read: new Set(), pagesLeft: APP_MAX_HELP_PAGES }
  const reached: string[] = []
  const lines: string[] = []
  for (const known of KNOWN_ANSWERS) {
    const text = await reach(known, ctx, sent, mode, state, typed)
    const hit = known.deciding.test(text)
    if (hit) reached.push(known.item.id)
    lines.push(`  ${hit ? 'reached' : 'MISSED '}  ${known.item.id}  ${known.item.text}  (${known.place})`)
  }
  process.stdout.write(`\nFree scored set, ${LABEL[mode]}: ${reached.length}/${KNOWN_ANSWERS.length}\n${lines.join('\n')}\n`)
  return reached
}

describe('the free scored set', () => {
  it('with the help pages the app links to, found and read with nothing typed in, reaches at least its floor', async () => {
    const found = await score('found')
    expect(found).toEqual(expect.arrayContaining(['k3', 'k7']))
    expect(found.length).toBeGreaterThanOrEqual(FLOOR_WITH_HELP)
  })

  it('with help pages typed in, reaches at least its floor', async () => {
    expect((await score('typed')).length).toBeGreaterThanOrEqual(FLOOR_WITH_HELP)
  })

  it('without help pages, reaches at least its floor', async () => {
    expect((await score('none')).length).toBeGreaterThanOrEqual(FLOOR_WITHOUT_HELP)
  })
})
