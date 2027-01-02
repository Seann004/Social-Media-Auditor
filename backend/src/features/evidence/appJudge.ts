/**
 * Judges one checklist item from the recorded steps of its app check: the step lines and the pages
 * seen at each step go to Phase 1's assessment, and one suggestion is stored with its flags and
 * close-ups. Finish observations are never passages and never evidence.
 */
import { randomUUID } from 'node:crypto'
import type { AppSession, AppSessionPool } from './appSession.js'
import type { AgentAccount, AppStep, StoppedBy } from './appTypes.js'
import { withoutChrome } from './appChrome.js'
import { helpPassagesFor, type HelpPages } from './appHelpPages.js'
import { rankPages, type RankedPage } from './appRelevance.js'
import { estimateTokens, type AssessedItem, type AssessItem, type PassageSource } from './assess.js'
import { APP_JUDGE_TOKENS, APP_RUN_MEMORY_PAGES, MAX_INPUT_TOKENS_PER_CALL } from './config.js'
import { isAboutDefault } from './flags.js'
import { normaliseForMatch } from './quotes.js'
import { hasBackedAnswer, hasVerifiedAnswer, isProvenAnswer, queryOf, storeRound, takeCloseUps, storeSuggestion, withAddition, withoutEvidence, type BatchContext, type Highlighter, type Round, type TokenMeter } from './runnerAssess.js'
import { highlightKey } from './runnerHighlights.js'
import { checkAction, type SafetyContext } from './appSafety.js'
import { isFullSweep, restoreAddress } from './appSteps.js'
import { unconfirmedClaim, withdrawnClaim, withdrawnNo, type AccountQuote, type ClaimCheckInput, type QuoteAccount } from './claimCheck.js'
import { abortable, isGroqLimit, logRunProblem, type RunCtx } from './runnerShared.js'
import type { PageSummary, Passage, SuggestedResult, Suggestion } from './types.js'

export const APP_NO_STEPS_REASON = 'The check ended before any page of the app could be recorded.'
const SEARCH_INCOMPLETE = 'The search was not complete, so no answer is suggested.'

/** What the judge's copy of a step line says in place of the text the AI typed (ruling A20). */
const TYPED_IN_LINE = 'typed text into'
/** The position of a step's own line among the passages of its page: SafetyAudit's words, not the app's. */
export const STEP_LINE_POSITION = 0
/** How many of the most relevant pages are read whole before the judge turns to the rest. */
const FULL_PAGES = 3
const EDGE_PUNCTUATION = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu
const WORD = /[\p{L}\p{N}]+(?:['\u2019][\p{L}\p{N}]+)*/gu
/** A quote sharing this many consecutive words with a typed text is the AI's own (ruling A20c). */
const SHARED_RUN_WORDS = 4
/** A typed text of at least this many words, found whole inside a quote, makes the quote the AI's own (ruling A20c). */
const WHOLE_TYPED_MIN_WORDS = 2

export interface JudgeInput {
  item: AssessItem
  platform: string
  steps: AppStep[]
  /** Step positions (from 1) the AI named as its evidence when it finished. */
  evidenceSteps: number[]
  stoppedBy: StoppedBy | null
  meter: TokenMeter
  highlighter: Highlighter | null
  /** The project's help pages, when a pages run has read them: the passages that match the item go to the judge too. */
  helpPages?: HelpPages
  /** The run's test accounts: the judge is told each one's age and whether it is untouched. */
  accounts?: readonly AgentAccount[]
  /** Steps earlier items of this run recorded (the run memory): their pages are judged with the item's own. */
  earlierSteps?: readonly AppStep[]
  /** More steps of the run, whose pages are not sent: a text the AI typed in them is its own words too, on whatever page it shows. */
  otherSteps?: readonly AppStep[]
  /** The run's token cap: a reply that left the item out is asked again only if one more judge call still fits. */
  maxTokens?: number
}

/**
 * The passages of one judge call. The newest step lines that fit in half the budget, sent in step
 * order (the oldest are dropped first); then round-robin over the pages' passages, in their
 * priority order, within the rest of the budget, skipping any passage already sent as a step line.
 */
/** Passages of one of the top pages read before every other page has had one: a long page cannot fill the budget alone. */
const FULL_PAGE_PASSAGES = 4

/**
 * The step pages' passages as lists the selection takes one from in turn: each of the first few passages of the most
 * relevant pages is a list of its own, so those are read first; every other passage waits in its page's list.
 */
export function pagePassageLists(ranked: readonly RankedPage[]): Passage[][] {
  const rests: Passage[][] = []
  const lists = ranked.flatMap((page, rank) => {
    if (rank >= FULL_PAGES || page.score <= 0) return [page.passages]
    const rest = page.passages.slice(FULL_PAGE_PASSAGES)
    if (rest.length > 0) rests.push(rest)
    return page.passages.slice(0, FULL_PAGE_PASSAGES).map((p) => [p])
  })
  // The rest of a top page waits behind every other page.
  return [...lists, ...rests]
}

export function selectStepPassages(stepLines: Passage[], pagePassages: Passage[][], maxTokens: number = MAX_INPUT_TOKENS_PER_CALL): Passage[] {
  const lineBudget = maxTokens / 2
  const newestFirst: Passage[] = []
  let used = 0
  for (const line of [...stepLines].reverse()) {
    const cost = estimateTokens(line.text)
    if (used + cost > lineBudget) break
    newestFirst.push(line)
    used += cost
  }
  const selected = [...newestFirst].reverse()
  const sent = new Set(selected.map((p) => p.id))
  const rounds = Math.max(0, ...pagePassages.map((list) => list.length))
  for (let round = 0; round < rounds; round++) {
    for (const list of pagePassages) {
      const p = list[round]
      if (!p || sent.has(p.id)) continue
      const cost = estimateTokens(p.text)
      if (used + cost > maxTokens) continue
      sent.add(p.id)
      selected.push(p)
      used += cost
    }
  }
  return selected
}

/**
 * What the judge reads: the step lines and step pages within the budget less what the help passages need, then the help
 * passages. Without that room, step pages fill the budget and the app's own policy pages never reach the judge.
 */
export function judgePassages(stepLines: Passage[], pagePassages: Passage[][], help: readonly Passage[], maxTokens: number = MAX_INPUT_TOKENS_PER_CALL): Passage[] {
  const helpCost = help.reduce((total, p) => total + estimateTokens(p.text), 0)
  const room = Math.max(maxTokens / 2, maxTokens - helpCost)
  return withHelpPassages(selectStepPassages(stepLines, pagePassages, room), help, maxTokens)
}

/** The step passages, then the help passages that still fit in the budget, in their order. */
export function withHelpPassages(selected: Passage[], help: readonly Passage[], maxTokens: number = MAX_INPUT_TOKENS_PER_CALL): Passage[] {
  let used = selected.reduce((total, p) => total + estimateTokens(p.text), 0)
  const sent = new Set(selected.map((p) => p.id))
  const added: Passage[] = []
  for (const p of help) {
    const cost = estimateTokens(p.text)
    if (sent.has(p.id) || used + cost > maxTokens) continue
    added.push(p)
    used += cost
  }
  return [...selected, ...added]
}

/** Per help passage id, the address of the help page it was read from. */
function helpSourcesOf(help: readonly Passage[], helpPages: HelpPages | undefined): Array<readonly [string, PassageSource]> {
  return help.flatMap((p) => {
    const url = helpPages?.urlOf.get(p.pageId)
    return url === undefined ? [] : [[p.id, { helpPage: url }] as const]
  })
}

/** Every text the AI typed in this check, whatever the outcome. */
function typedTexts(steps: AppStep[]): string[] {
  return steps.flatMap((s) => (s.action.type === 'type' ? [s.action.text] : []))
}

/** The options the AI named in selects that were refused or failed. A done select's option was offered by the app. */
function namedOptions(steps: AppStep[]): string[] {
  return steps.flatMap((s) => (s.action.type === 'select' && (s.outcome === 'refused' || s.outcome === 'failed') ? [s.action.option] : []))
}

/** The whole words of a text: NFKC, lower case, whitespace collapsed. */
function wordsOf(text: string): string[] {
  return normaliseForMatch(text).toLowerCase().match(WORD) ?? []
}

/** Every run of `size` consecutive words, joined by single spaces. */
function runsOf(words: string[], size: number): string[] {
  return words.length < size ? [] : words.slice(0, words.length - size + 1).map((_, i) => words.slice(i, i + size).join(' '))
}

/** How A20b compares a quote with what the AI wrote: NFKC, whitespace collapsed, lower case, no punctuation at either end. */
function comparable(text: string): string {
  return normaliseForMatch(text).toLowerCase().replace(EDGE_PUNCTUATION, '')
}

/** The judge's copy of a step line says `typed text into ...`: what the AI typed is not the app's. The stored line keeps it. */
function withoutTypedText(passage: Passage, steps: AppStep[]): Passage {
  if (passage.position !== STEP_LINE_POSITION) return passage
  const step = steps.find((s) => s.pageId === passage.pageId)
  if (step?.action.type !== 'type') return passage
  const text = passage.text.split(`typed "${step.action.text}" into`).join(TYPED_IN_LINE)
  return text === passage.text ? passage : { ...passage, text }
}

/**
 * Rulings A20b and A20c. A quote is unproven when:
 * - it is contained in anything the AI wrote (a typed text, or the option of a refused or failed
 *   select), however the app showed it: cut short, in capitals;
 * - it shares 4 or more consecutive whole words with a typed text, as when the app wraps the text
 *   (`[value: …]`, "Your post: …");
 * - it contains, as whole words, a whole typed text of 2 or more words;
 * - or it names the line of a refused, failed or stopped step: that line is SafetyAudit's own rule
 *   or error, not the app's doing.
 * A one-word typed text (a search for "private") is covered by containment only.
 */
export function unprovenRule(steps: AppStep[]): (quote: string, passage: Passage) => boolean {
  const typed = typedTexts(steps)
  const written = [...typed, ...namedOptions(steps)].map(comparable)
  const typedWords = typed.map(wordsOf)
  const sharedRuns = new Set(typedWords.flatMap((words) => runsOf(words, SHARED_RUN_WORDS)))
  const wholeTyped = typedWords.filter((words) => words.length >= WHOLE_TYPED_MIN_WORDS).map((words) => words.join(' '))
  const notDoneLines = new Set(steps.flatMap((s) => (s.pageId !== null && s.outcome !== 'done' ? [s.pageId] : [])))
  return (quote, passage) => {
    if (passage.position === STEP_LINE_POSITION && notDoneLines.has(passage.pageId)) return true
    const wanted = comparable(quote)
    if (written.some((text) => text.includes(wanted))) return true
    const words = wordsOf(quote)
    if (runsOf(words, SHARED_RUN_WORDS).some((run) => sharedRuns.has(run))) return true
    const padded = ` ${words.join(' ')} `
    return wholeTyped.some((text) => padded.includes(` ${text} `))
  }
}

/** Page ids: the pages of the evidence steps, in the order named, then the other step pages, newest first. */
function namedPages(stepPages: AppStep[], evidenceSteps: number[]): string[] {
  const byPosition = new Map(stepPages.map((s) => [s.position, s.pageId as string]))
  return evidenceSteps.flatMap((n) => (byPosition.has(n) ? [byPosition.get(n) as string] : []))
}

/** Per passage id, the account and step whose page it came from, for the judge to attribute each page (fix A2). */
function sourcesOf(passages: Passage[], stepPages: AppStep[], earlierPageIds: ReadonlySet<string>): Map<string, PassageSource> {
  const stepOfPage = new Map(stepPages.map((s) => [s.pageId as string, s]))
  return new Map(
    passages.flatMap((p) => {
      const step = stepOfPage.get(p.pageId)
      if (step === undefined) return []
      const source: PassageSource = earlierPageIds.has(p.pageId)
        ? { account: step.accountLabel, step: step.position, fromEarlierItem: true }
        : { account: step.accountLabel, step: step.position }
      return [[p.id, source] as const]
    }),
  )
}

/** A page's content as compared for "seen again": its account and the text of its passages, step line left out. */
function contentKey(accountKey: string, passages: readonly Passage[]): string {
  return `${accountKey}\u0000${passages.map((p) => p.text).join('\u0000')}`
}

/** The pages to rank with one copy of each content kept: the newest, which comes last, wins. */
function withoutRepeats<T extends { pageId: string; accountKey: string; passages: Passage[] }>(pages: T[]): T[] {
  const newestOf = new Map(pages.map((page) => [contentKey(page.accountKey, page.passages), page.pageId]))
  return pages.filter((page) => page.passages.length === 0 || newestOf.get(contentKey(page.accountKey, page.passages)) === page.pageId)
}

export function groupByPage(passages: readonly Passage[]): Map<string, Passage[]> {
  const byPage = new Map<string, Passage[]>()
  for (const p of passages) byPage.set(p.pageId, [...(byPage.get(p.pageId) ?? []), p])
  return byPage
}

/**
 * A "no" (or, under rule 11, a "yes, not offered") that rests on a search (no page states it) stands only when SafetyAudit
 * recorded that it opened every settings section it found, nothing stopped the check, and it quotes
 * where it looked. It is never "high": an inference from a search is weaker than a quoted statement.
 * The field means nothing on other answers.
 */
function honestNotFound(results: AssessedItem[], check: { swept: boolean; stopped: boolean }): AssessedItem[] {
  return results.map((r) => {
    // A "no" (rule 8: the feature does not exist) or a "yes" (rule 11: it is not offered to an untouched account's age group).
    if (!r.notFoundAfterSearch || (r.suggestedResult !== 'no' && r.suggestedResult !== 'yes')) return { ...r, notFoundAfterSearch: false }
    if (!check.swept || check.stopped || r.quotes.length === 0) {
      return { ...r, suggestedResult: null, evidenceSufficient: false, notFoundAfterSearch: false, confidence: 'low', reason: `${SEARCH_INCOMPLETE} ${r.reason}` }
    }
    return r.confidence === 'high' ? { ...r, confidence: 'medium' } : r
  })
}

/**
 * A yes or no that has quotes gets a second look when the server is set up for it. A claim the quotes
 * do not show becomes "no answer". Errors of the second call never lose the first answer, except an abort
 * and a Groq limit, which end the check as they would anywhere else. `rests`: what an answer from the saved pages rests on; one
 * that rests on a search or a picture is checked without a quote too, and one on a search, or a "no", is taken back when it isn't agreed with.
 */
export async function confirmClaims(
  ctx: RunCtx,
  item: AssessItem,
  results: AssessedItem[],
  meter: TokenMeter,
  accountOf: (passageId: string | null) => QuoteAccount | undefined,
  { rests, pictures }: Pick<ClaimCheckInput, 'rests' | 'pictures'> = {},
): Promise<AssessedItem[]> {
  const isSearch = rests?.on === 'search'
  const verify = ctx.deps.app?.verifyClaim
  if (!verify) return results
  const checked: AssessedItem[] = []
  for (const r of results) {
    const claim = r.suggestedResult
    const quotes = r.quotes
      .filter((q) => q.text.trim() !== '')
      .map((q): string | AccountQuote => {
        const account = accountOf(q.passageId)
        return account === undefined ? q.text : { text: q.text, account }
      })
    const isClaim = claim === 'yes' || claim === 'no' || (claim === 'not_applicable' && rests !== undefined)
    if (!isClaim || (quotes.length === 0 && !isSearch && rests?.on !== 'picture')) {
      checked.push(r)
      continue
    }
    try {
      const verdict = await abortable(
        verify({ item, claim, quotes, apiKey: ctx.deps.apiKey, model: ctx.deps.model, signal: ctx.signal, ...(r.notFoundAfterSearch ? { notFound: true } : {}), ...(rests === undefined ? {} : { rests }), ...(pictures === undefined ? {} : { pictures }) }),
        ctx.signal,
      )
      meter.add(verdict.tokensUsed)
      if (!verdict.supported) checked.push(isSearch ? withdrawnClaim(r) : claim === 'no' && rests !== undefined ? withdrawnNo(r) : unconfirmedClaim(r))
      else if (verdict.isUnread === true) checked.push(isSearch ? withdrawnClaim(r, false) : r)
      else checked.push({ ...r, secondCheckAgreed: true })
    } catch (err) {
      if (ctx.signal.aborted || isGroqLimit(err)) throw err
      logRunProblem(ctx, `Could not run the second check of a claim, so ${isSearch ? 'it is taken back' : 'the first answer stands'}`, err)
      checked.push(isSearch ? withdrawnClaim(r, false) : r)
    }
  }
  return checked
}

/**
 * Judges the item from its steps and stores one suggestion with source `app`. Stores a null
 * suggestion without calling the AI when no step recorded a page. Returns null when the AI left the
 * item out (or the item was deleted meanwhile). A failed AI call, a Groq limit among them, is thrown
 * on to the caller.
 */
export async function judgeItem(ctx: RunCtx, input: JudgeInput): Promise<Suggestion | null> {
  return (await judgeRound(ctx, input)).store()
}

/** One judgement of an item, not stored yet: what it answered, whether a quote proves that answer, and how to store it. */
export interface Judgement {
  result: SuggestedResult | null
  /** A "yes" or "no" with at least one quote found in a passage sent, and not doubted by the second check. */
  verifiedAnswer: boolean
  /** Any answer, a "partially" too, with at least one quote found in a passage sent, and not doubted by the second check. */
  backed: boolean
  /** Whether a second check agreed and nothing about the answer is marked (see isProvenAnswer). */
  proven: boolean
  /** From the saved pages only: the quotes that were found, with their page. */
  proof?: readonly { pageId: string; text: string }[]
  /** From the saved pages only: whether it rests on not finding anything, rather than on something a page shows. */
  isByAbsence?: boolean
  /** From the saved pages only: whether only the platform's own pages state the answer, while the app itself would show it. */
  lacksAppProof?: boolean
  /** Stores the judgement as the item's one suggestion of the run. `addition` is a sentence of SafetyAudit's own, put after the AI's reason. */
  store: (addition?: string) => Promise<Suggestion | null>
  /** Takes the close-ups now, while the item's pages are still open; the judgement returned stores those later. */
  hold: () => Promise<Judgement>
}

/** Judges the item as judgeItem does, but leaves storing to the caller (for a second judgement at the end of the run). */
export async function judgeRound(ctx: RunCtx, input: JudgeInput): Promise<Judgement> {
  const { item, platform } = input
  const batch: BatchContext = {
    platform,
    pages: new Map(),
    failedPages: [],
    source: 'app',
    stoppedBy: input.stoppedBy === null ? undefined : new Map([[item.id, input.stoppedBy]]),
  }
  const ownPages = [...input.steps].filter((s) => s.pageId !== null).sort((a, b) => a.position - b.position)
  const withPage = (input.earlierSteps ?? []).filter((s) => s.pageId !== null)
  const newest = withPage.slice(-APP_RUN_MEMORY_PAGES)
  // An earlier item's full settings sweep is a fact of the run: its step line is always sent, however old.
  const earlierSweeps = withPage.filter((s) => isFullSweep(s) && !newest.includes(s))
  const earlier = [...earlierSweeps, ...newest]
  const earlierPageIds = new Set(earlier.map((s) => s.pageId as string))
  // The run memory first, then the item's own pages: of two pages with the same content the item's own is kept.
  const stepPages = [...earlier, ...ownPages]
  const allSteps = [...(input.earlierSteps ?? []), ...input.steps]
  if (stepPages.length === 0) {
    const store = (addition?: string) => storeSuggestion(ctx, { ...withoutEvidence(ctx, item, batch, APP_NO_STEPS_REASON), reason: withAddition(APP_NO_STEPS_REASON, addition) })
    const empty: Judgement = { result: null, verifiedAnswer: false, backed: false, proven: false, store, hold: async () => empty }
    return empty
  }

  const passages = await ctx.deps.repo.listPassagesOfPages(stepPages.map((s) => s.pageId as string))
  const byPage = groupByPage(passages.map((p) => withoutTypedText(p, allSteps)))
  // Step lines are the item's own actions, plus any earlier full settings sweep; other earlier lines say what another check did.
  const lineSteps = [...earlier.filter(isFullSweep), ...ownPages]
  const stepLines = lineSteps.flatMap((s) => (byPage.get(s.pageId as string) ?? []).filter((p) => p.position === STEP_LINE_POSITION))
  // The pages that hold the item's own words come first, after the ones the AI named; repeated pages are read once.
  // The site's menu, repeated on every page, is taken out first: it would make every page look relevant and use the budget.
  const rankable = withoutRepeats(withoutChrome(
    stepPages.map((s) => ({
      pageId: s.pageId as string,
      accountKey: s.accountLabel ?? '',
      passages: (byPage.get(s.pageId as string) ?? []).filter((p) => p.position !== STEP_LINE_POSITION),
    })),
  ))
  const ranked = rankPages(queryOf(item), rankable, namedPages(ownPages, input.evidenceSteps))
  // The most relevant pages are read whole (their text and their controls, where the chosen option shows) before the others.
  const pagePassages = pagePassageLists(ranked)
  const help = input.helpPages === undefined ? [] : await helpPassagesFor(ctx.deps.repo, item, input.helpPages)
  const selected = judgePassages(stepLines, pagePassages, help)
  const passageSources = new Map([...sourcesOf(selected, stepPages, earlierPageIds), ...helpSourcesOf(help.filter((p) => selected.includes(p)), input.helpPages)])

  const ask = async () => {
    const reply = await abortable(
      ctx.deps.assessBatch({
        items: [item],
        passages: selected,
        platform,
        apiKey: ctx.deps.apiKey,
        model: ctx.deps.model,
        evidenceKind: 'app',
        passageSources,
        accounts: (input.accounts ?? []).map(({ label, ageGroup, age, untouched }) => ({ label, ageGroup, age, untouched })),
      }),
      ctx.signal,
    )
    input.meter.add(reply.tokensUsed)
    return reply
  }
  const answers = (o: { results: AssessedItem[] }) => o.results.some((r) => r.itemId === item.id)
  const first = await ask()
  // A reply that leaves the item out (unreadable or off-schema) is asked once more, so the item's steps are not wasted.
  const roomForAnother = input.maxTokens === undefined || input.meter.used() + APP_JUDGE_TOKENS <= input.maxTokens
  const output = answers(first) || !roomForAnother ? first : await ask()
  if (!answers(first)) {
    const how = !roomForAnother ? '; not asked again (budget)' : answers(output) ? '; asked again' : ' twice'
    logRunProblem(ctx, `The AI's reply left the item out${how}`, item.id)
  }
  // A full settings sweep is a fact of the run: any item's sweep counts.
  const check = { swept: allSteps.some(isFullSweep), stopped: input.stoppedBy !== null }
  const accountOf = quoteAccountsOf(selected, stepPages, input.accounts ?? [])
  const results = await confirmClaims(ctx, item, honestNotFound(output.results.filter((r) => r.itemId === item.id), check), input.meter, accountOf)

  const round: Round = {
    selected,
    found: new Map([[item.id, selected.length]]),
    results,
    isUnproven: unprovenRule([...(input.otherSteps ?? []), ...allSteps]),
    // A step line is SafetyAudit's own words, never on the page: close-ups are for page text.
    takesCloseUp: (p) => p.position !== STEP_LINE_POSITION,
    defaultItem: (itemId) => itemId === item.id && isAboutDefault(`${item.name ?? ''} ${item.text}`),
  }
  const mine = results.find((r) => r.itemId === item.id)
  const judgement = (highlighter: Highlighter | null): Judgement => ({
    result: mine?.suggestedResult ?? null,
    verifiedAnswer: mine?.secondCheckUnconfirmed !== true && hasVerifiedAnswer(round, item.id),
    backed: mine?.secondCheckUnconfirmed !== true && hasBackedAnswer(round, item.id),
    proven: isProvenAnswer(round, batch, item.id),
    store: async (addition) => (await storeRound(ctx, round, batch, highlighter, addition))[0] ?? null,
    hold: async () => {
      const paths = await takeCloseUps(ctx, round, highlighter)
      return judgement(async () => paths)
    },
  })
  return judgement(input.highlighter)
}

/**
 * The test account whose step page a sent passage came from: passage, its page, the step that
 * recorded that page, that step's account. Step lines, help pages, unknown passages and accounts no
 * longer in the run have none.
 */
function quoteAccountsOf(selected: Passage[], stepPages: AppStep[], accounts: readonly AgentAccount[]): (passageId: string | null) => QuoteAccount | undefined {
  // A step line is SafetyAudit's own words, not the app's page: it shows no account's settings. A full settings sweep's line is
  // the exception: it says every section was opened for its account, which the "not offered to an age group" proof needs.
  const sweepPages = new Set(stepPages.filter(isFullSweep).map((s) => s.pageId as string))
  const pageOf = new Map(selected.filter((p) => p.position !== STEP_LINE_POSITION || sweepPages.has(p.pageId)).map((p) => [p.id, p.pageId]))
  const labelOf = new Map(stepPages.map((s) => [s.pageId as string, s.accountLabel]))
  const byLabel = new Map(accounts.map(({ label, ageGroup, age, untouched }) => [label, { label, ageGroup, age, untouched: untouched === true }]))
  return (passageId) => {
    const pageId = passageId === null ? undefined : pageOf.get(passageId)
    const label = pageId === undefined ? undefined : labelOf.get(pageId)
    return label === undefined || label === null ? undefined : byLabel.get(label)
  }
}

/** Whether the session is still on the page: its redacted live address against the page's stored (redacted) address. */
function isStillOn(session: AppSession, pageUrl: string): boolean {
  try {
    return session.currentUrl() === pageUrl
  } catch {
    return false
  }
}

async function photograph(ctx: RunCtx, session: AppSession, quote: string, pageUrl: string): Promise<string | null> {
  let image: Buffer | null
  try {
    image = await session.photographQuote(quote)
  } catch (err) {
    logRunProblem(ctx, `Could not take a close-up on ${pageUrl}`, err)
    return null
  }
  if (image === null) return null
  const path = `${ctx.run.projectId}/${ctx.run.id}/highlight-${randomUUID()}.jpg`
  try {
    await ctx.deps.screenshots.upload(path, image)
    return path
  } catch (err) {
    logRunProblem(ctx, `Could not save a close-up of ${pageUrl}`, err)
    return null
  }
}

/** What the safety rules need to know before a stored address is opened again. */
type CheckedApp = Pick<SafetyContext, 'accounts' | 'appUrl' | 'loginDomains'>

/** The session of an account that rests, back on this page. Null when it can't be had: the card then shows the step's picture. */
async function reopenAt(ctx: RunCtx, pool: AppSessionPool, accountId: string, pageUrl: string, app: CheckedApp): Promise<AppSession | null> {
  try {
    const address = restoreAddress(pageUrl)
    const currentAccount = app.accounts.find((a) => a.id === accountId) ?? null
    if (!checkAction({ type: 'open_link', url: address }, null, { ...app, currentAccount }).allowed) return null
    const session = await pool.reopened(accountId)
    if (session === null) return null
    if ((await session.gotoInApp(address)).blockedReason !== null) return null
    await session.read()
    return session
  } catch (err) {
    logRunProblem(ctx, `Could not open ${pageUrl} again for a close-up`, err)
    return null
  }
}

/** Each account's newest recorded step page: the only page of that account the live session can still show. */
function newestPageOfEach(steps: AppStep[]): Map<string, string> {
  const newest = new Map<string, AppStep>()
  for (const step of steps) {
    if (step.pageId === null || step.accountId === null) continue
    const known = newest.get(step.accountId)
    if (known === undefined || step.position > known.position) newest.set(step.accountId, step)
  }
  return new Map([...newest.values()].map((s) => [s.pageId as string, s.accountId as string]))
}

/**
 * Close-ups from the live sessions. A quote is photographed only on its account's newest step page,
 * and only while that session is still on the page's address, so the picture is of the page the
 * quote came from (an older step on the same address may no longer look the same). A quote that
 * cannot be photographed is left out. An account that rests gets its page back first, at that address. Never rejects.
 */
export function liveHighlighter(
  ctx: RunCtx,
  pool: AppSessionPool,
  steps: AppStep[],
  pages: ReadonlyMap<string, PageSummary>,
  app: CheckedApp,
): Highlighter {
  const accountOfPage = newestPageOfEach(steps)
  return async (quotesByPage) => {
    const paths = new Map<string, string>()
    for (const [pageId, quotes] of quotesByPage) {
      const page = pages.get(pageId)
      const accountId = accountOfPage.get(pageId) ?? null
      if (!page || accountId === null || quotes.length === 0 || ctx.signal.aborted) continue
      const pageUrl = page.finalUrl ?? page.url
      const session = pool.get(accountId) ?? (await reopenAt(ctx, pool, accountId, pageUrl, app))
      if (session === null) continue
      for (const quote of quotes) {
        if (ctx.signal.aborted || !isStillOn(session, pageUrl)) break
        const path = await photograph(ctx, session, quote, pageUrl)
        if (path !== null) paths.set(highlightKey(pageId, quote), path)
      }
    }
    return paths
  }
}
