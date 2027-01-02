/**
 * The pictures of the quotes a run has stored. A saved page's own picture shows what the window showed then, which on a long page
 * is rarely the quoted words. So when the answers are final, each quoted page is opened once more and its words are photographed
 * with a box around them. A quote that can't be shown keeps its page's picture, and its card says so.
 */
import { randomUUID } from 'node:crypto'
import type { AuditMemory } from './appAuditItem.js'
import type { AppSession } from './appSession.js'
import { appPassagesOf } from './appSteps.js'
import type { AgentAccount, AppView } from './appTypes.js'
import { highlightGuard } from './capture.js'
import { MAX_PICTURED_PAGES_PER_RUN } from './config.js'
import { lookAt, mayOpen, stepOf, type ProofSetup } from './proofCheck.js'
import { isQuoteVerified } from './quotes.js'
import { createRobotsChecker } from './robots.js'
import { endIfRunGone, logRunProblem, type RunCtx } from './runnerShared.js'
import type { CapturedPage, Suggestion } from './types.js'

/** A control as a read lists it: `e18 switch "Targeted ads" [on]`. The number is another one at each read. */
const CONTROL_LINE = /^(?:e\d+ )?[a-z]+ "([^"]+)"/
const CONTROL_NUMBER = /\be\d+ (?=[a-z]+ ")/g

/** What a person sees of the quote on the page: of a control its name, of several the first one's. */
export function wordsToShow(quote: string): string {
  return CONTROL_LINE.exec(quote.trim())?.[1] ?? quote
}

/** The quote's parts that must all still be on the page: its sentence, or each control it lists. */
function partsOf(quote: string): string[] {
  const text = quote.trim()
  return CONTROL_LINE.test(text) ? text.split(CONTROL_NUMBER).map((p) => p.trim()).filter((p) => p !== '') : [text]
}

interface Wanted {
  id: string
  text: string
}

/** The found quotes that have no picture of their own yet, by page. */
function wantedOf(suggestions: readonly Suggestion[]): Map<string, Wanted[]> {
  const byPage = new Map<string, Wanted[]>()
  for (const { id, pageId, quoteText, verified, highlightScreenshotPath } of suggestions.flatMap((s) => s.quotes)) {
    if (!verified || pageId === null || highlightScreenshotPath !== null) continue
    byPage.set(pageId, [...(byPage.get(pageId) ?? []), { id, text: quoteText }])
  }
  return byPage
}

async function keep(ctx: RunCtx, wanted: readonly Wanted[], image: Buffer): Promise<void> {
  const path = `${ctx.run.projectId}/${ctx.run.id}/highlight-${randomUUID()}.jpg`
  await ctx.deps.screenshots.upload(path, image)
  for (const { id } of wanted) await ctx.deps.repo.setQuoteHighlight(id, path)
}

const byText = (wanted: readonly Wanted[]): Map<string, Wanted[]> => new Map(wanted.map(({ text }) => [text, wanted.filter((w) => w.text === text)]))

const isOn = (view: AppView, quote: string): boolean => {
  const passages = appPassagesOf('', view).slice(1)
  return partsOf(quote).every((part) => passages.some((p) => isQuoteVerified(part, p.text)))
}

async function photographOnScreen(ctx: RunCtx, session: AppSession, view: AppView, wanted: readonly Wanted[]): Promise<Wanted[]> {
  const missed: Wanted[] = []
  for (const [text, same] of byText(wanted)) {
    const image = !ctx.signal.aborted && isOn(view, text) ? await session.photographQuote(wordsToShow(text)) : null
    if (image === null) missed.push(...same)
    else await keep(ctx, same, image)
  }
  return missed
}

/** The app's own screen, as its account sees it. An app may show another version of a page the next time, so it is opened twice. */
async function pictureScreen(ctx: RunCtx, setup: ProofSetup, who: AgentAccount, page: CapturedPage, wanted: readonly Wanted[]): Promise<void> {
  const url = page.finalUrl ?? page.url
  if (!mayOpen(setup, who, url)) return
  const session = await setup.pool.open(who.id)
  let missed = [...wanted]
  for (let look = 0; look < 2 && missed.length > 0 && !ctx.signal.aborted; look += 1) {
    if (setup.pool.stateOf(who.id).unusable !== null) return
    const view = await lookAt(session, { url })
    if (view === null) return
    missed = await photographOnScreen(ctx, session, view, missed)
  }
}

/** A help or policy page, as anyone sees it, under the same rules as when it was read. It may not be drawn in time at first, so it is opened twice. */
async function picturePublic(ctx: RunCtx, page: CapturedPage, wanted: readonly Wanted[]): Promise<void> {
  const pageUrl = page.finalUrl ?? page.url
  const { guard, highlights } = ctx.deps
  const same = byText(wanted)
  const navigationGuard = highlightGuard(pageUrl, guard, createRobotsChecker(guard))
  let missed = [...same.keys()]
  for (let look = 0; look < 2 && missed.length > 0 && !ctx.signal.aborted; look += 1) {
    const images = await highlights({ browser: await ctx.browser(), guard, navigationGuard, pageUrl, quotes: missed, signal: ctx.signal })
    for (const [quote, image] of images) await keep(ctx, same.get(quote) ?? [], image)
    missed = missed.filter((quote) => !images.has(quote))
  }
}

/**
 * Takes the pictures of the stored answers' quotes. An answer never depends on it: a picture that can't be taken is left out.
 * The app's screens come first, then its pages are closed, as a long public page beside an open app is the most a server holds.
 */
export async function pictureQuotes(ctx: RunCtx, setup: ProofSetup, suggestions: readonly Suggestion[], memory: AuditMemory): Promise<void> {
  const quoted = [...wantedOf(suggestions)].slice(0, MAX_PICTURED_PAGES_PER_RUN).map(([pageId, wanted]) => ({ pageId, wanted, step: stepOf(memory, pageId) }))
  const order = [...quoted.filter((q) => q.step !== undefined), ...quoted.filter((q) => q.step === undefined)]
  let isAppOpen = true
  for (const { pageId, wanted, step } of order) {
    if (ctx.signal.aborted) return
    try {
      const page = await ctx.deps.repo.getPage(pageId)
      if (page === null) continue
      if (step !== undefined) {
        const who = setup.agents.find((a) => a.id === step.accountId && setup.connected.has(a.id))
        if (who !== undefined) await pictureScreen(ctx, setup, who, page, wanted)
        continue
      }
      if (isAppOpen) await setup.pool.rest()
      isAppOpen = false
      await picturePublic(ctx, page, wanted)
    } catch (err) {
      await endIfRunGone(ctx)
      logRunProblem(ctx, 'Could not take the pictures of the words quoted from a page', err)
    }
  }
}
