/**
 * Answers one item from every saved page of the app: the AI says what the pages show, its quotes are looked up in them, and a
 * fixed rule turns that into the result (resultRule.ts). The app isn't opened.
 */
import { callAiJson, type AiPart } from './aiCall.js'
import type { AuditMemory } from './appAuditItem.js'
import { APP_NO_STEPS_REASON, confirmClaims, STEP_LINE_POSITION, unprovenRule, type Judgement } from './appJudge.js'
import { dayOf } from './dayOf.js'
import { stepsOfWalks } from './appLibrary.js'
import { appMapOf, readMapPages, withoutNames, type AppMap, type MapPage } from './appMap.js'
import { isQuoteVerified } from './quotes.js'
import { pathOf, SETTINGS_SWEEP_DONE } from './appSteps.js'
import type { AgentAccount, AppStep, StoppedBy } from './appTypes.js'
import type { AssessedItem, AssessItem } from './assess.js'
import type { ClaimRests, QuoteAccount } from './claimCheck.js'
import { MAP_MAX_INPUT_TOKENS, MAP_MAX_PICTURES, MAX_OUTPUT_TOKENS_PER_CALL } from './config.js'
import { isAboutDefault } from './flags.js'
import { showsInApp, type ItemPlace } from './itemPlaceTypes.js'
import { noteSent, OverBudgetError, questionCost } from './mapCost.js'
import { LIMITS } from './fixedMeasures.js'
import { bookOf, MAP_SYSTEM_PROMPT, questionParts, readingAgeOf, readReply, type MapBook, type MapReply, type PagePicture, withTitles } from './mapPrompt.js'
import { decideResult, findingOfParts, partsNote, placeIsComplete, type Decision, type PlaceState } from './resultRule.js'
import { draftQuotes, hasBackedAnswer, hasVerifiedAnswer, isProvenAnswer, storeRound, storeSuggestion, takeCloseUps, withAddition, withoutEvidence, type BatchContext, type Highlighter, type Round, type TokenMeter } from './runnerAssess.js'
import { abortable, logRunProblem, type RunCtx } from './runnerShared.js'
import type { Passage } from './types.js'

const UNREADABLE = "The AI's reply could not be read twice, so this item has no answer."
const NEEDS_PERSON = {
  picture: 'This rests on a picture, which no quote can prove. Look at it before you accept the answer.',
  opinion: 'This item asks for an opinion. The answer is a proposal: decide it yourself.',
}

export interface MapAnswerInput {
  item: AssessItem
  map: AppMap
  memory: AuditMemory
  /** Where the item can be checked. Null: not sorted yet. */
  place: ItemPlace | null
  stoppedBy: StoppedBy | null
  /** What was just done in the app for this item. */
  steps?: readonly AppStep[]
  /** Takes close-ups of the quotes, while the pages of these steps are still open. */
  highlighter?: Highlighter
  meter: TokenMeter
  /** The run's token cap. Its first question is always asked; any other only if it still fits (OverBudgetError). */
  cap: number
}

interface Reply {
  reply: MapReply
  /** The pictures the AI was shown before it gave this reply, by page label. */
  seen: ReadonlyMap<string, Buffer>
}

async function ask(ctx: RunCtx, meter: TokenMeter, user: AiPart[]): Promise<MapReply | null> {
  const call = ctx.deps.app?.askMap ?? callAiJson
  noteSent(meter, user, ctx.deps.now())
  const { content, tokens, costTokens } = await abortable(
    call({ apiKey: ctx.deps.apiKey, model: ctx.deps.model, system: MAP_SYSTEM_PROMPT, user, maxTokens: MAX_OUTPUT_TOKENS_PER_CALL, signal: ctx.signal }),
    ctx.signal,
  )
  meter.add(costTokens ?? tokens)
  return readReply(content)
}

/** The pictures the AI asked for, as far as they can be read. */
async function picturesOf(ctx: RunCtx, book: MapBook, labels: readonly string[]): Promise<PagePicture[]> {
  const wanted = [...new Set(labels)]
    .flatMap((label) => {
      const path = book.pageOf.get(label)?.screenshotPath ?? null
      return path === null ? [] : [{ label, path }]
    })
    .slice(0, MAP_MAX_PICTURES)
  const read = await Promise.all(
    wanted.map(async ({ label, path }): Promise<PagePicture[]> => {
      try {
        return [{ label, jpeg: await ctx.deps.screenshots.download(path) }]
      } catch (err) {
        logRunProblem(ctx, "Could not read a page's picture, so the item is answered without it", err)
        return []
      }
    }),
  )
  return read.flat()
}

async function askOfPages(ctx: RunCtx, { item, meter, cap, memory, steps = [] }: MapAnswerInput, book: MapBook): Promise<Reply | null> {
  const hasRoom = (parts: AiPart[]): boolean => meter.used() + questionCost(meter, MAP_SYSTEM_PROMPT, parts, ctx.deps.now()) <= cap
  const taken = steps.map((s) => withoutNames(s.line, memory.names))
  const question = questionParts(book, item, taken)
  if (meter.used() > 0 && !hasRoom(question)) throw new OverBudgetError()
  const first = (await ask(ctx, meter, question)) ?? (hasRoom(question) ? await ask(ctx, meter, question) : null)
  if (first === null) return null
  const fromText: Reply = { reply: first, seen: new Map() }
  if (first.wantPictures.length === 0) return fromText
  const pictures = await picturesOf(ctx, book, first.wantPictures)
  const withPictures = questionParts(book, item, taken, pictures)
  if (pictures.length === 0 || !hasRoom(withPictures)) return fromText
  const second = await ask(ctx, meter, withPictures)
  return second === null ? fromText : { reply: second, seen: new Map(pictures.map((p) => [p.label, p.jpeg])) }
}

/** The account whose screen, or whose record of opened settings, a passage is from. */
function accountsOf({ map, memory }: MapAnswerInput): (passageId: string | null) => QuoteAccount | undefined {
  const labelOf = new Map([
    ...map.pages.flatMap((page) => page.passages.map((p) => [p.id, page.account] as const)),
    ...map.sweeps.map(({ account, passage }) => [passage.id, account] as const),
  ])
  const byLabel = new Map(memory.accounts.map(({ label, ageGroup, age, untouched }) => [label, { label, ageGroup, age, untouched: untouched === true }]))
  return (passageId) => {
    const label = passageId === null ? undefined : labelOf.get(passageId)
    return label === undefined || label === null ? undefined : byLabel.get(label)
  }
}

/** The clicks to the quoted page that is furthest from the start. Null when the way to one of them isn't known. */
const clicksToAll = (quoted: readonly MapPage[]): number | null => {
  const counted = quoted.flatMap((p) => p.clicks ?? [])
  return counted.length === 0 || counted.length < quoted.length ? null : Math.max(...counted)
}

/** An item that asks whether something is easy to find, and nothing more: doing something takes more than the way to its page. */
const EASY_TO_FIND = /\beas(?:y to (?:find|locate|reach)|ily (?:found|located|reached|accessible))\s*[.?]?\s*$/i
/** It asks for more, or for the opposite. */
const ASKS_MORE = /\b(?:not|hard|difficult|hidden|buried|fails?|without|prominent\w*|clear\w*|plain|visible|intelligible|concise)\b/i

/**
 * Whether a fixed measure settles the item. For finding something only a short way to it does: it is no proof of a "no", and
 * there may be a shorter way than a long one.
 */
function isMeasured(item: AssessItem, place: ItemPlace | null, quoted: readonly MapPage[], decision: Decision, finding: MapReply['finding']): boolean {
  if (place?.measure === 'plain') return quoted.length > 0 && quoted.every((p) => readingAgeOf(p) !== null)
  const isShown = finding === 'shown' && decision.basis === 'proof'
  return place?.measure === 'steps' && isShown && EASY_TO_FIND.test(item.text) && !ASKS_MORE.test(item.text) && (clicksToAll(quoted) ?? Infinity) <= LIMITS.clicks
}

/** Whether the account is as old as the item needs: a teenager's defaults say nothing of an adult's. */
function isOfAge({ ageGroup }: Pick<AgentAccount, 'ageGroup'>, place: ItemPlace | null): boolean {
  const needs = place?.needs ?? []
  const asksMinor = needs.includes('child') || needs.includes('young')
  const asksAdult = needs.includes('adult')
  return asksMinor === asksAdult || (ageGroup === 'adult') === asksAdult
}

interface ProofPiece {
  page: MapPage
  text: string
  /** The AI says that this quote settles what holds from the start (holdsFromStart). */
  settlesStart: boolean
}

/**
 * Whether the proof shows the default itself, and not only what one account is set to now: the platform states it, or every
 * quoted screen is an untouched account's (SafetyAudit never changes one), of the age the item is about.
 */
function showsDefault({ map, memory, place }: MapAnswerInput, quoted: readonly ProofPiece[], isBySearch: boolean): boolean {
  const untouched = new Set(memory.accounts.filter((a) => a.untouched === true && isOfAge(a, place)).map((a) => a.label))
  const isUntouched = (account: string | null): boolean => account !== null && untouched.has(account)
  if (isBySearch) return map.sweeps.length > 0 && map.sweeps.every((s) => isUntouched(s.account))
  const screens = quoted.filter(({ page }) => page.kind === 'screen')
  if (screens.length > 0 && screens.every(({ page }) => isUntouched(page.account))) return true
  return quoted.some(({ page, text, settlesStart }) => page.kind !== 'screen' && (settlesStart || isAboutDefault(text)))
}

/** Whether the item asks for an opinion: as it was sorted, or as the AI says of one that isn't sorted yet. */
const asksOpinion = (place: ItemPlace | null, reply: MapReply): boolean => (place === null ? reply.isOpinion : place.measure !== 'none')

interface Found {
  decision: Decision
  /** Why a person must decide, whatever the answer rests on. */
  needsPerson: string | null
  /** The pages whose picture is the only proof. */
  pictures: readonly MapPage[]
  jpegs: readonly Buffer[]
  rests: ClaimRests
  /** Whether the proof shows a default itself (showsDefault). */
  isDefaultShown: boolean
  /** Whether only the platform's own pages state the answer, while the app itself would show it. */
  lacksAppProof: boolean
}

const notHigh = (confidence: AssessedItem['confidence']): AssessedItem['confidence'] => (confidence === 'high' ? 'medium' : confidence)

const MIN_TELLING_CHARS = 30

/**
 * The quotes, each with a page that holds its words. Of many pages that look alike, the AI may quote one and name another. Words
 * that another account's screen shows are left: that account may have other settings.
 */
function onPagesThatSaySo(quotes: AssessedItem['quotes'], map: AppMap, sent: readonly Passage[]): AssessedItem['quotes'] {
  const pageOf = new Map(map.pages.map((p) => [p.pageId, p]))
  const passageOf = new Map(sent.map((p) => [p.id, p]))
  return quotes.map((quote) => {
    if (quote.text.trim().length < MIN_TELLING_CHARS) return quote
    const named = passageOf.get(quote.passageId ?? '')
    const holding = sent.filter((p) => pageOf.has(p.pageId) && isQuoteVerified(quote.text, p.text))
    if (named !== undefined && holding.some((p) => p.pageId === named.pageId)) return quote
    const accountOf = (p: Passage): string | null => pageOf.get(p.pageId)?.account ?? null
    const from = pageOf.get(named?.pageId ?? '')
    const fitting = from?.kind === 'screen' ? holding.filter((p) => accountOf(p) === from.account) : holding
    if (new Set(fitting.map(accountOf)).size !== 1) return quote
    const best = fitting.find((p) => pageOf.get(p.pageId)?.otherVisit !== true && pageOf.get(p.pageId)?.lookedOnly !== true) ?? fitting[0]
    return best === undefined ? quote : { ...quote, passageId: best.id }
  })
}

/** The quotes, each moved from a page of an earlier visit to the newest saved screen of that account that says the same, if one does. */
function onNewestPages(quotes: AssessedItem['quotes'], map: AppMap, sent: readonly Passage[]): AssessedItem['quotes'] {
  const pageOf = new Map(map.pages.map((p) => [p.pageId, p]))
  const passageOf = new Map(sent.map((p) => [p.id, p]))
  return quotes.map((quote) => {
    const from = passageOf.get(quote.passageId ?? '')
    const older = pageOf.get(from?.pageId ?? '')
    if (older?.otherVisit !== true) return quote
    // A few words (such as Who can see this) may stand in another section too.
    const isTelling = quote.text.trim().length >= MIN_TELLING_CHARS
    const newest = sent.find((p) => {
      const page = pageOf.get(p.pageId)
      return page?.kind === 'screen' && page.otherVisit !== true && page.lookedOnly !== true && page.account === older.account && pathOf(page.url) === pathOf(older.url) && (isTelling ? isQuoteVerified(quote.text, p.text) : p.text === from?.text)
    })
    return newest === undefined ? quote : { ...quote, passageId: newest.id }
  })
}

/** For an answer that the newest saved visit didn't show. */
const shownEarlier = ({ savedAt }: MapPage): string => `The app showed this on an earlier visit (${dayOf(savedAt)}), and not on the newest saved one.`

/** The answer as every judge gives it, with its quotes still to be stored. */
function assessedOf({ item, map }: MapAnswerInput, reply: MapReply, quotes: AssessedItem['quotes'], { decision, needsPerson, pictures, lacksAppProof }: Pick<Found, 'decision' | 'needsPerson' | 'pictures' | 'lacksAppProof'>): AssessedItem {
  const { result, basis, reason } = decision
  const isByAbsence = basis === 'absence'
  const quoted = new Set(quotes.map((q) => q.passageId))
  const earlier = isByAbsence ? undefined : map.pages.find((p) => p.otherVisit === true && p.passages.some((x) => quoted.has(x.id)))
  const seenIn = pictures.length === 0 ? undefined : `Seen in the picture of ${pictures.map((p) => `"${p.title}"`).join(', ')}.`
  return {
    itemId: item.id,
    suggestedResult: result,
    reason: result === null ? withAddition(reason, reply.reason) : withAddition(withAddition(reply.reason, seenIn), earlier === undefined ? undefined : shownEarlier(earlier)),
    // What isn't there can't be quoted: the record that everything was opened stands in for it.
    quotes: isByAbsence ? map.sweeps.map(({ passage }) => ({ passageId: passage.id, text: passage.text })) : quotes,
    evidenceSufficient: result !== null,
    conflicting: reply.conflicting,
    webAssessable: true,
    confidence: result === null ? 'low' : isByAbsence || needsPerson !== null || lacksAppProof ? notHigh(reply.confidence) : reply.confidence,
    notFoundAfterSearch: isByAbsence,
    ...(needsPerson === null ? {} : { needsPerson }),
    ...(lacksAppProof ? { notSeenInApp: true } : {}),
  }
}

const placeOf = ({ map, memory, place, stoppedBy }: MapAnswerInput, leftOut: readonly MapPage[]): PlaceState =>
  placeIsComplete({ map, place, accounts: memory.accounts, leftOut, isStopped: stoppedBy !== null })

/** What the reply comes to: its quotes looked up, its pictures checked against those it was shown, and the rule applied. */
function findingOf(input: MapAnswerInput, book: MapBook, { reply, seen }: Reply, quotes: AssessedItem['quotes'], round: Round, state: PlaceState): Found {
  const { map, memory, place } = input
  const sent = new Map(round.selected.map((p) => [p.id, p]))
  const verified = draftQuotes({ quotes } as AssessedItem, sent, round).filter((d) => d.verified && !d.text.includes(SETTINGS_SWEEP_DONE))
  const shown = [...new Set(reply.pictureProof)].flatMap((label) => {
    const [page, jpeg] = [book.pageOf.get(label), seen.get(label)]
    return page === undefined || jpeg === undefined ? [] : [{ page, jpeg }]
  })
  const decision = decideResult({
    finding: reply.finding,
    hasProof: verified.length > 0 || shown.length > 0,
    absenceMeans: reply.absenceMeans,
    place: state,
    isPlatformWord: place?.group === 'word',
  })
  const { finding } = reply
  if (decision.result === null) return { decision, needsPerson: null, pictures: [], jpegs: [], rests: { on: 'quote', finding }, isDefaultShown: false, lacksAppProof: false }
  const isBySearch = decision.basis === 'absence'
  // A quote beside a picture may be about something else: the picture still needs a person's eyes.
  const isByPicture = shown.length > 0 && !isBySearch
  const quotedPages = map.pages.filter((page) => verified.some((d) => d.passage?.pageId === page.pageId))
  const isSettledByMeasure = isMeasured(input.item, place, quotedPages, decision, finding)
  const isOpinion = asksOpinion(place, reply) && !isSettledByMeasure
  const startPassage = reply.holdsFromStart === null ? undefined : book.passageOf.get(reply.holdsFromStart)
  const proof: ProofPiece[] = [
    ...verified.flatMap(({ passage, text }) => map.pages.filter((page) => page.pageId === passage?.pageId).map((page) => ({ page, text, settlesStart: passage !== undefined && passage.id === startPassage?.id }))),
    ...(isByPicture ? shown.map(({ page }) => ({ page, text: '', settlesStart: false })) : []),
  ]
  const clicks = place?.measure === 'steps' ? clicksToAll(quotedPages) : null
  const readingAges = place?.measure === 'plain' ? quotedPages.flatMap((p) => readingAgeOf(p) ?? []) : []
  return {
    decision,
    needsPerson: isByPicture ? NEEDS_PERSON.picture : isOpinion ? NEEDS_PERSON.opinion : null,
    pictures: isByPicture ? shown.map((s) => s.page) : [],
    jpegs: isByPicture ? shown.map((s) => s.jpeg) : [],
    rests: isBySearch
      ? { on: 'search', finding, searched: map.pages.map((p) => `${p.kind}: ${withoutNames(p.title, memory.names)}`) }
      : { on: isByPicture ? 'picture' : 'quote', finding, ...(readingAges.length === 0 ? {} : { readingAge: Math.max(...readingAges) }), ...(clicks === null ? {} : { clicksFromStart: clicks }) },
    isDefaultShown: showsDefault(input, proof, isBySearch),
    lacksAppProof:
      decision.basis === 'proof' && decision.result !== 'not_applicable' && !isSettledByMeasure && (place === null ? reply.showsInApp : showsInApp(place)) && proof.every(({ page }) => page.kind !== 'screen'),
  }
}

const unanswered = (ctx: RunCtx, item: AssessItem, batch: BatchContext, reason: string): Judgement => {
  const judgement: Judgement = {
    result: null,
    verifiedAnswer: false,
    backed: false,
    proven: false,
    store: (addition) => storeSuggestion(ctx, { ...withoutEvidence(ctx, item, batch, reason), reason: withAddition(reason, addition) }),
    hold: async () => judgement,
  }
  return judgement
}

export async function answerFromMap(ctx: RunCtx, input: MapAnswerInput): Promise<Judgement> {
  const { item, map, memory, stoppedBy, meter } = input
  const batch: BatchContext = {
    platform: memory.platform,
    pages: new Map(),
    failedPages: [],
    source: 'app',
    stoppedBy: stoppedBy === null ? undefined : new Map([[item.id, stoppedBy]]),
  }
  const reading = readMapPages(map, item, MAP_MAX_INPUT_TOKENS, memory.atStart === undefined ? map : await appMapOf(ctx, memory.atStart))
  if (reading.passages.length === 0) return unanswered(ctx, item, batch, APP_NO_STEPS_REASON)

  const book = bookOf(map, reading.passages, memory, reading.start)
  const given = await askOfPages(ctx, input, book)
  if (given === null) {
    logRunProblem(ctx, "The AI's reply about an item could not be read", item.id)
    return unanswered(ctx, item, batch, UNREADABLE)
  }

  const state = placeOf(input, reading.leftOut)
  const { parts } = given.reply
  const finding = findingOfParts(given.reply.finding, parts, given.reply.quotes.length > 0, state.isComplete)
  const isNotFull = finding === 'partly_shown' || (finding === 'unclear' && parts.some((p) => p.shown === 'yes' || p.shown === 'in_part'))
  const reason = withAddition(given.reply.reason, isNotFull ? partsNote(parts, state.isComplete) : undefined)
  const answer: Reply = { ...given, reply: { ...given.reply, finding, reason: withTitles(reason, book, memory.names) } }

  const selected: Passage[] = [...book.passageOf.values()]
  const walked = stepsOfWalks(memory.screens.walks)
  const asked: Round = {
    selected,
    found: new Map([[item.id, selected.length]]),
    results: [],
    isUnproven: unprovenRule([...walked, ...memory.visited, ...memory.typed]),
    takesCloseUp: (p) => p.position !== STEP_LINE_POSITION,
    defaultItem: (itemId) => itemId === item.id && isAboutDefault(`${item.name ?? ''} ${item.text}`),
  }
  const named = answer.reply.quotes.map((q) => ({ passageId: book.passageOf.get(q.passageId)?.id ?? null, text: q.text }))
  const quotes = onNewestPages(onPagesThatSaySo(named, map, selected), map, selected)
  const found = findingOf(input, book, answer, quotes, asked, state)
  const results = await confirmClaims(ctx, item, [assessedOf(input, answer.reply, quotes, found)], meter, accountsOf(input), { rests: found.rests, ...(found.jpegs.length === 0 ? {} : { pictures: found.jpegs }) })

  const round: Round = { ...asked, results, ...(found.isDefaultShown ? { defaultItem: undefined } : {}) }
  const isDoubted = results[0]?.secondCheckUnconfirmed === true
  const isByPicture = found.pictures.length > 0
  const byId = new Map(selected.map((p) => [p.id, p]))
  const isAnswered = results[0]?.suggestedResult !== null
  const proof = results.flatMap((r) => (isAnswered ? draftQuotes(r, byId, round) : [])).flatMap((d) => (d.verified && d.passage !== undefined ? [{ pageId: d.passage.pageId, text: d.text }] : []))
  const result = results[0]?.suggestedResult ?? null
  const isFromEarlier = map.pages.some((p) => p.otherVisit === true && proof.some((q) => q.pageId === p.pageId))
  const judgement = (highlighter: Highlighter | null): Judgement => ({
    result,
    // What a picture shows can't be quoted, and looking in the app again would show the same picture.
    verifiedAnswer: !isDoubted && (hasVerifiedAnswer(round, item.id) || (isByPicture && (result === 'yes' || result === 'no'))),
    backed: !isDoubted && (hasBackedAnswer(round, item.id) || isByPicture),
    proven: !isFromEarlier && isProvenAnswer(round, batch, item.id),
    proof,
    isByAbsence: found.rests.on === 'search',
    lacksAppProof: found.lacksAppProof && result !== null,
    store: async (addition) => (await storeRound(ctx, round, batch, highlighter, addition))[0] ?? null,
    hold: async () => {
      const paths = await takeCloseUps(ctx, round, highlighter)
      return judgement(async () => paths)
    },
  })
  return judgement(input.highlighter ?? null)
}
