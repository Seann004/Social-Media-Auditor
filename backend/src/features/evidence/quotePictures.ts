/**
 * The pictures of the quotes a run has stored. A saved page's own picture shows what the window showed then, which on a long page
 * is rarely the quoted words. So each quoted page is opened once more and its words are photographed with a box around them: a
 * screen of the app right after its item, while the app is open anyway, and a public page at the end, with the app closed. Opened
 * all at once at the end, the app's pages took a small server over its memory. A quote that can't be shown keeps its page's
 * picture, and its card says so.
 */
import { randomUUID } from 'node:crypto'
import type { AuditMemory } from './appAuditItem.js'
import { appPassagesOf } from './appSteps.js'
import type { AgentAccount, AppView } from './appTypes.js'
import { openedKind } from './appMap.js'
import { highlightGuard } from './capture.js'
import { logCaptureFailure } from './captureLog.js'
import { MAX_PICTURED_PAGES_PER_RUN, PICTURE_MEMORY_SHARE } from './config.js'
import { lookAt, mayOpen, stepOf, type ProofSetup } from './proofCheck.js'
import { isQuoteVerified } from './quotes.js'
import { createRobotsChecker } from './robots.js'
import { highlightKey } from './runnerHighlights.js'
import { endIfRunGone, logRunProblem, type RunCtx } from './runnerShared.js'
import { readServerMemory } from './serverMemory.js'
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

/** The pictures this run has taken, by page and quote: an answer that is stored again gets them back. */
export type QuotePictures = ReadonlyMap<string, string>

/** Whether the server has memory to spare for another page. Always so where there is no limit. */
export async function hasRoomForPicture(read: typeof readServerMemory = readServerMemory): Promise<boolean> {
  const memory = await read()
  return memory === null || memory.usedMb <= memory.limitMb * PICTURE_MEMORY_SHARE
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

const byText = (wanted: readonly Wanted[]): Map<string, Wanted[]> => new Map(wanted.map(({ text }) => [text, wanted.filter((w) => w.text === text)]))

/** Saves the picture, and keeps it with the quotes of these words. */
async function keep(ctx: RunCtx, pageId: string, wanted: readonly Wanted[], image: Buffer): Promise<[string, string]> {
  const path = `${ctx.run.projectId}/${ctx.run.id}/highlight-${randomUUID()}.jpg`
  await ctx.deps.screenshots.upload(path, image)
  for (const { id } of wanted) await ctx.deps.repo.setQuoteHighlight(id, path)
  return [highlightKey(pageId, wanted[0]?.text ?? ''), path]
}

const isOn = (view: AppView, quote: string): boolean => {
  const passages = appPassagesOf('', view).slice(1)
  return partsOf(quote).every((part) => passages.some((p) => isQuoteVerified(part, p.text)))
}

const addressOf = (page: CapturedPage): string => page.finalUrl ?? page.url

function leaveOut<T>(url: string, why: string, taken: T): T {
  logCaptureFailure('Left quotes without a picture of their words', url, why)
  return taken
}

/** One screen of the app, as its account sees it. An app may show another version of a page the next time, so it is opened twice. */
async function pictureScreen(ctx: RunCtx, setup: ProofSetup, who: AgentAccount, page: CapturedPage, wanted: readonly Wanted[]): Promise<[string, string][]> {
  const url = addressOf(page)
  if (!mayOpen(setup, who, url)) return []
  const session = await setup.pool.open(who.id)
  let taken: [string, string][] = []
  let missed = [...byText(wanted)]
  for (let look = 0; look < 2 && missed.length > 0 && !ctx.signal.aborted; look += 1) {
    if (setup.pool.stateOf(who.id).unusable !== null) return taken
    if (!(await hasRoomForPicture())) return leaveOut(url, 'The server has too little memory to spare.', taken)
    const view = await lookAt(setup, who, session, { url })
    if (view === null) return leaveOut(url, 'The app showed something else at this address.', taken)
    const left: typeof missed = []
    for (const [text, same] of missed) {
      const image = !ctx.signal.aborted && isOn(view, text) ? await session.photographQuote(wordsToShow(text)) : null
      if (image === null) left.push([text, same])
      else taken = [...taken, await keep(ctx, page.id, same, image)]
    }
    missed = left
  }
  return missed.length === 0 ? taken : leaveOut(url, `The words of ${missed.length} were not in sight.`, taken)
}

/** A public page, as anyone sees it, under the same rules as when it was read. It may not be drawn in time at first, so it is opened twice. */
async function picturePublic(ctx: RunCtx, page: CapturedPage, wanted: readonly Wanted[]): Promise<void> {
  const pageUrl = addressOf(page)
  const { guard, highlights } = ctx.deps
  const same = byText(wanted)
  const navigationGuard = highlightGuard(pageUrl, guard, createRobotsChecker(guard))
  let missed = [...same.keys()]
  for (let look = 0; look < 2 && missed.length > 0 && !ctx.signal.aborted && (await hasRoomForPicture()); look += 1) {
    const images = await highlights({ browser: await ctx.browser(), guard, navigationGuard, pageUrl, quotes: missed, signal: ctx.signal })
    for (const [quote, image] of images) await keep(ctx, page.id, same.get(quote) ?? [], image)
    missed = missed.filter((quote) => !images.has(quote))
  }
}

/** Does `work` for each page. An answer never depends on a picture, so one that can't be taken is left out. */
async function eachPage(ctx: RunCtx, pages: readonly (readonly [string, Wanted[]])[], work: (page: CapturedPage, wanted: Wanted[]) => Promise<void>): Promise<void> {
  for (const [pageId, wanted] of pages) {
    if (ctx.signal.aborted) return
    try {
      const page = await ctx.deps.repo.getPage(pageId)
      if (page !== null) await work(page, wanted)
    } catch (err) {
      await endIfRunGone(ctx)
      logRunProblem(ctx, 'Could not take the pictures of the words quoted from a page', err)
    }
  }
}

/** Takes the pictures of an answer that rests on screens of the app, while the app is open. Gives the run's pictures with these. */
export async function pictureScreens(ctx: RunCtx, setup: ProofSetup, answer: Suggestion | null, memory: AuditMemory, known: QuotePictures): Promise<QuotePictures> {
  let pictures = known
  await eachPage(ctx, [...wantedOf(answer === null ? [] : [answer])], async (page, all) => {
    const wanted = all.filter((w) => !pictures.has(highlightKey(page.id, w.text)))
    const step = stepOf(memory, page.id)
    const who = setup.agents.find((a) => a.id === step?.accountId && setup.connected.has(a.id))
    // The app's rules read the same for everyone: they are photographed at the end, without the app.
    if (who === undefined || wanted.length === 0 || openedKind(addressOf(page)) === 'policy') return
    pictures = new Map([...pictures, ...(await pictureScreen(ctx, setup, who, page, wanted))])
  })
  return pictures
}

/**
 * At the end of a run, with the app closed: gives each final answer the pictures taken of its quotes, and takes those of public
 * pages. A page that was opened in the app may be a public one too, such as its rules; of a control only the app shows the state.
 */
export async function pictureTheRest(ctx: RunCtx, setup: Pick<ProofSetup, 'pool'>, answers: readonly Suggestion[], memory: AuditMemory, pictures: QuotePictures): Promise<void> {
  await setup.pool.rest()
  let opened = 0
  await eachPage(ctx, [...wantedOf(answers)], async (page, all) => {
    for (const { id, text } of all) {
      const path = pictures.get(highlightKey(page.id, text))
      if (path !== undefined) await ctx.deps.repo.setQuoteHighlight(id, path)
    }
    const isScreen = stepOf(memory, page.id) !== undefined
    const wanted = all.filter(({ text }) => !pictures.has(highlightKey(page.id, text)) && !(isScreen && CONTROL_LINE.test(text.trim())))
    if (wanted.length === 0 || opened >= MAX_PICTURED_PAGES_PER_RUN) return
    opened += 1
    await picturePublic(ctx, page, wanted)
  })
}
