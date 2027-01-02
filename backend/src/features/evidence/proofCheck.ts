/**
 * Before an answer from the saved pages is stored, the page it rests on is opened once more in the app. When its words are gone,
 * the page is saved as it is now and the item is judged once more.
 */
import { helpOf, withVisit, type AuditMemory } from './appAuditItem.js'
import { looksLikeVisitorsPage } from './appConnection.js'
import { stepsOfWalks } from './appLibrary.js'
import { nextPosition } from './appCollect.js'
import { wayPast } from './coveringPage.js'
import type { Judgement } from './appJudge.js'
import { appMapOf, type AppMap, type MapPage } from './appMap.js'
import type { CheckSetup } from './appRunSetup.js'
import { capturePages, type CapturedPageData } from './capture.js'
import { checkAction, detectBlock } from './appSafety.js'
import type { AppSession } from './appSession.js'
import { isOtherVersion } from './appVersions.js'
import { appPassagesOf, pathOf, recordStep, restoreAddress } from './appSteps.js'
import type { AgentAccount, AppStep, AppView } from './appTypes.js'
import { answerFromMap, type MapAnswerInput } from './mapAnswer.js'
import { dayOf } from './dayOf.js'
import { OverBudgetError } from './mapCost.js'
import { isQuoteVerified } from './quotes.js'
import { passagesOf, storePage } from './runnerCapture.js'
import { endIfRunGone, logRunProblem, type RunCtx } from './runnerShared.js'

export type ProofSetup = Pick<CheckSetup, 'appRepo' | 'pool' | 'source' | 'agents' | 'connected'>

/** An answer rarely rests on more pages; each one takes a page load. */
const MAX_PAGES = 3

export interface LiveAnswer {
  judgement: Judgement
  /** With what was opened for this answer. */
  memory: AuditMemory
  /** A sentence for the answer when a page it rests on was not opened again. */
  addition: string | null
}

export type ProofState = 'there' | 'gone' | 'not_opened'

interface Proof {
  page: MapPage
  quotes: readonly string[]
}

/** The saved pages the answer's quotes are from. */
function proofsOf(judgement: Judgement, map: AppMap): Proof[] {
  const quotes = judgement.proof ?? []
  return map.pages
    .filter((page) => quotes.some((q) => q.pageId === page.pageId))
    .map((page) => ({ page, quotes: quotes.filter((q) => q.pageId === page.pageId).map((q) => q.text) }))
}

export const stepOf = ({ screens, visited }: AuditMemory, pageId: string): AppStep | undefined => [...stepsOfWalks(screens.walks), ...visited].find((s) => s.pageId === pageId)

const holdsAll = (view: AppView, quotes: readonly string[]): boolean => {
  const passages = appPassagesOf('', view).slice(1)
  return quotes.every((q) => passages.some((p) => isQuoteVerified(q, p.text)))
}

interface Seen {
  view: AppView
  screenshot: Buffer | null
}

const safetyOf = ({ agents, source }: Pick<ProofSetup, 'agents' | 'source'>, who: AgentAccount) => ({ accounts: agents, currentAccount: who, appUrl: source.appUrl, loginDomains: source.loginDomains })

/** The open page. A page that only covers the app for a moment is passed first, when the safety rules allow its button. */
async function readPast(setup: Pick<ProofSetup, 'agents' | 'source'>, who: AgentAccount, session: AppSession): Promise<AppView> {
  const view = await session.read()
  const ref = detectBlock(view) === null ? wayPast(view) : null
  if (ref === null || !checkAction({ type: 'click', ref }, view, safetyOf(setup, who)).allowed) return view
  await session.execute({ type: 'click', ref })
  return session.read()
}

/** The page as the account sees it now. Null when the app shows something else at its address, or what a visitor gets there. */
export async function lookAt(setup: Pick<ProofSetup, 'agents' | 'source'>, who: AgentAccount, session: AppSession, page: Pick<MapPage, 'url'>): Promise<AppView | null> {
  const { blockedReason } = await session.gotoInApp(restoreAddress(page.url))
  if (blockedReason !== null) return null
  const view = { ...(await readPast(setup, who, session)), url: session.currentUrl() }
  const isIt = pathOf(view.url) === pathOf(page.url) && detectBlock(view) === null && !looksLikeVisitorsPage(view)
  return isIt ? view : null
}

/** Whether the safety rules let this account open the saved page's address. */
export function mayOpen(setup: Pick<ProofSetup, 'agents' | 'source'>, who: AgentAccount, url: string): boolean {
  return checkAction({ type: 'open_link', url: restoreAddress(url) }, null, safetyOf(setup, who)).allowed
}

/** Whether the page still says so. `seen`: the page as it is now, when it doesn't. */
async function reopen(setup: ProofSetup, who: AgentAccount, { page, quotes }: Proof, step: AppStep): Promise<{ state: ProofState; seen: Seen | null }> {
  const notOpened = { state: 'not_opened' as const, seen: null }
  const { pool } = setup
  if (!mayOpen(setup, who, page.url)) return notOpened
  const session = await pool.open(who.id)
  if (pool.stateOf(who.id).unusable !== null) return notOpened
  const first = await lookAt(setup, who, session, page)
  if (first === null) return notOpened
  if (holdsAll(first, quotes)) return { state: 'there', seen: null }
  // What a click showed (a tab, a pop-up) isn't there at the address alone: that says nothing.
  if (step.action.type !== 'open_link') return notOpened
  // A page may have been read before all of it was drawn.
  const second = await lookAt(setup, who, session, page)
  if (second === null) return notOpened
  return holdsAll(second, quotes) ? { state: 'there', seen: null } : { state: 'gone', seen: { view: second, screenshot: await session.screenshot() } }
}

/** Saves the page as it is now, as a step of the item, and forgets the old one. */
async function replaced(ctx: RunCtx, setup: ProofSetup, itemId: string, who: AgentAccount, page: MapPage, { view, screenshot }: Seen, memory: AuditMemory): Promise<AuditMemory> {
  const { repo, screenshots } = ctx.deps
  const position = nextPosition(await setup.appRepo.listSteps(ctx.run.id, itemId))
  const step = await recordStep(
    { run: { id: ctx.run.id, projectId: ctx.run.projectId }, itemId, repo, screenshots, appRepo: setup.appRepo },
    { position, account: who, action: { type: 'open_link', url: restoreAddress(page.url) }, outcome: 'done', detail: 'The page had changed since it was saved.', refusalReason: null, view, screenshot },
  )
  const known = await withVisit(ctx, setup.appRepo, memory, itemId, [step])
  return { ...known, outdated: new Set([...(known.outdated ?? []), page.pageId]) }
}

/** A public page as anyone sees it now, under the same rules as when it was read. Null when it can't be read at its address. */
async function lookAsVisitor(ctx: RunCtx, page: MapPage): Promise<CapturedPageData | null> {
  let found: CapturedPageData | null = null
  await capturePages({
    browser: await ctx.browser(),
    guard: ctx.deps.guard,
    startUrls: [page.url],
    respectRobots: true,
    signal: ctx.signal,
    limits: { maxPages: 1, maxDepth: 0 },
    onPage: async (data) => {
      found = data
    },
  })
  const seen = found as CapturedPageData | null
  return seen?.accessStatus === 'ok' && pathOf(seen.finalUrl ?? seen.url) === pathOf(page.url) ? seen : null
}

/** Whether a public page still says so. When it doesn't, it is saved as it is now, in place of the old one. */
async function reopenPublic(ctx: RunCtx, setup: ProofSetup, { page, quotes }: Proof, memory: AuditMemory): Promise<{ state: ProofState; memory: AuditMemory }> {
  const saysSo = (data: CapturedPageData): boolean => quotes.every((q) => passagesOf(data).some((p) => isQuoteVerified(q, p.text)))
  const there = { state: 'there' as const, memory: { ...memory, reopened: new Set([...(memory.reopened ?? []), page.pageId]) } }
  // A long policy page beside an open app is the most a small server has to hold.
  await setup.pool.rest()
  const first = await lookAsVisitor(ctx, page)
  if (first === null) return { state: 'not_opened', memory }
  if (saysSo(first)) return there
  // A page may have been read before all of it was drawn.
  const second = await lookAsVisitor(ctx, page)
  if (second === null) return { state: 'not_opened', memory }
  if (saysSo(second)) return there
  if (!(await storePage(ctx, second))) return { state: 'not_opened', memory }
  const help = (await helpOf(ctx, setup.appRepo, memory.screens)) ?? memory.help
  return { state: 'gone', memory: { ...memory, help, outdated: new Set([...(memory.outdated ?? []), page.pageId]) } }
}

const isReadInRun = (ctx: RunCtx, { help }: AuditMemory, pageId: string): boolean => (help?.sources ?? []).some((s) => s.runId === ctx.run.id && s.pageIds.has(pageId))

/** Whether this run opened the page already, for this item or another. */
const isOpenedInRun = (ctx: RunCtx, memory: AuditMemory, pageId: string): boolean =>
  stepOf(memory, pageId)?.runId === ctx.run.id || memory.reopened?.has(pageId) === true || isReadInRun(ctx, memory, pageId)

export interface ProofCheck {
  state: ProofState
  /** The pages that were not opened again. */
  unopened: MapPage[]
  /** Those that were opened, and showed another version of the page. */
  otherVersions: MapPage[]
  memory: AuditMemory
}

/** Whether the saved pages the answer rests on still say so in the app. A page opened in this run already isn't opened again. */
export async function proofStillThere(ctx: RunCtx, setup: ProofSetup, itemId: string, judgement: Judgement, map: AppMap, memory: AuditMemory): Promise<ProofCheck> {
  let known = memory
  let isGone = false
  const unopened: MapPage[] = []
  const otherVersions: MapPage[] = []
  for (const proof of proofsOf(judgement, map).slice(0, MAX_PAGES)) {
    const { page } = proof
    if (isOpenedInRun(ctx, known, page.pageId)) continue
    const step = stepOf(known, page.pageId)
    const who = setup.agents.find((a) => a.id === step?.accountId && setup.connected.has(a.id))
    const isPublic = page.kind !== 'screen'
    if ((!isPublic && (step === undefined || who === undefined)) || ctx.signal.aborted) {
      unopened.push(page)
      continue
    }
    try {
      if (isPublic) {
        const looked = await reopenPublic(ctx, setup, proof, known)
        known = looked.memory
        if (looked.state === 'not_opened') unopened.push(page)
        if (looked.state === 'gone') isGone = true
        continue
      }
      if (step === undefined || who === undefined) continue
      const { state, seen } = await reopen(setup, who, proof, step)
      if (seen !== null && (await isOtherVersion(ctx.deps.repo, known, { step, quotes: proof.quotes, passages: appPassagesOf('', seen.view) }))) {
        otherVersions.push(page)
        continue
      }
      if (state === 'not_opened') unopened.push(page)
      if (state === 'there') known = { ...known, reopened: new Set([...(known.reopened ?? []), page.pageId]) }
      if (seen !== null) {
        known = await replaced(ctx, setup, itemId, who, page, seen, known)
        isGone = true
      }
    } catch (err) {
      await endIfRunGone(ctx)
      logRunProblem(ctx, 'Could not open the page an answer rests on again', err)
      unopened.push(page)
    }
  }
  return { state: isGone ? 'gone' : unopened.length > 0 ? 'not_opened' : 'there', unopened, otherVersions, memory: known }
}

/** When the pages that weren't opened again were saved. */
function savedOn(pages: readonly MapPage[]): string | null {
  const days = pages.map((p) => p.savedAt).filter((at) => at !== '').sort()
  return days.length === 0 ? null : `This rests on a page saved on ${dayOf(days[0] as string)}, which was not opened again.`
}

const NOT_OPENED_AGAIN = / ?This rests on a page saved on [^,]+, which was not opened again\./

/** The sentence(s) without the one about pages not opened again, once every page the answer rests on was seen to say so in this run. */
export function withoutUnopened(addition: string): string | null {
  const left = addition.replace(NOT_OPENED_AGAIN, '').trim()
  return left === '' ? null : left
}

/** What to add to the answer about the pages that don't show its words now. */
function noteOn({ unopened, otherVersions }: ProofCheck): string | null {
  const notes = [otherVersions.length === 0 ? null : OTHER_VERSION, savedOn(unopened)].filter((n) => n !== null)
  return notes.length === 0 ? null : notes.join(' ')
}

/** The sentence for an answer that is stored before the pages it rests on are opened again. */
export function unopenedNote(ctx: RunCtx, judgement: Judgement, map: AppMap, memory: AuditMemory): string | null {
  return savedOn(proofsOf(judgement, map).map(({ page }) => page).filter((page) => !isOpenedInRun(ctx, memory, page.pageId)))
}

/** Answers the item from every saved page, and once more when the page its answer rests on has changed since. */
export async function answerWithLiveProof(ctx: RunCtx, setup: ProofSetup, input: Omit<MapAnswerInput, 'map'>): Promise<LiveAnswer> {
  return confirmWithLiveProof(ctx, setup, input, await answerFromMap(ctx, { ...input, map: await appMapOf(ctx, input.memory) }))
}

/** Opens the pages this answer rests on again, and judges the item once more when one has changed since it was saved. */
export async function confirmWithLiveProof(ctx: RunCtx, setup: ProofSetup, input: Omit<MapAnswerInput, 'map'>, judgement: Judgement): Promise<LiveAnswer> {
  const map = await appMapOf(ctx, input.memory)
  const check = await proofStillThere(ctx, setup, input.item.id, judgement, map, input.memory)
  if (check.state !== 'gone') return { judgement, memory: check.memory, addition: noteOn(check) }
  const newMap = await appMapOf(ctx, check.memory)
  let again: Judgement
  try {
    again = await answerFromMap(ctx, { ...input, memory: check.memory, map: newMap })
  } catch (err) {
    if (!(err instanceof OverBudgetError)) throw err
    // Its quote is gone from the app: a person decides, and it settles nothing.
    return { judgement: forPerson(judgement), memory: check.memory, addition: NOT_JUDGED_AGAIN }
  }
  // One visit that doesn't show it says too little to give up an answer that an earlier one showed.
  if ((again.result === null || again.isByAbsence === true) && judgement.isByAbsence !== true) return { judgement: forPerson(judgement), memory: check.memory, addition: NOT_THERE_NOW }
  const last = await proofStillThere(ctx, setup, input.item.id, again, newMap, check.memory)
  // Changed again, on another page: the item isn't judged a third time.
  return { judgement: again, memory: last.memory, addition: last.state === 'gone' ? CHANGING : noteOn(last) }
}

const forPerson = (judgement: Judgement): Judgement => ({ ...judgement, verifiedAnswer: false, backed: false, proven: false })

const OTHER_VERSION = "When this page was opened again, the app showed another version of it, without these words."
const NOT_THERE_NOW = "When the page this rests on was opened again, these words weren't on it, and no other page shows this. Check this answer yourself."
const CHANGING = 'Another page this rests on had changed too when it was opened again. Check this answer yourself.'
const NOT_JUDGED_AGAIN = "The page this rests on has changed since it was saved, and the run's money limit left no room to judge it again. Check this answer yourself."
