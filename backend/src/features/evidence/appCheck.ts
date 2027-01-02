/**
 * One checklist item, checked inside the app: the AI chooses one action at a time, the safety rules
 * check it, the session carries it out, and every step is recorded as evidence. Setting changes are
 * recorded so that they can be put back. Without an item, only the settings walk is made, and the AI is never asked.
 */
import { wait } from '../../lib/groq.js'
import { StepDecisionError, type AccountStatus, type DecideStep, type StepPrompt } from './appAgent.js'
import type { AppRepository } from './appRepository.js'
import { isLogInPage, isVisitorsPage, looksLikeVisitorsPage, showsSignInForm, type PasswordGate } from './appConnection.js'
import { ensureSignedIn } from './appConnectionCheck.js'
import { besidePasswordField, isCredentialField, SIGN_IN_CONTROL, saysSignInLockedOut, sendsSignIn, signInButtonOf } from './appFields.js'
import { canOnlyLook } from './browser.js'
import { dataRightsIn, LOOKED_ONLY, nextInLook } from './appLookOnly.js'
import { withNamedRef } from './namedRef.js'
import { DEAD_ENDS_KEPT, isDeadEnd, isRepeat, isStatefulRole, labelOf, NOTHING_NEW_DETAIL, nextOpening, nothingNewRefusal, pageState, readingOf, repeatRefusal, returnsToDeadEnd, SAME_OPENINGS, sameOpeningRefusal, type DoneAction, type Opening } from './appRepeat.js'
import { pageDetail, type PageDetailOptions } from './appStepNotes.js'
import { addressOpens, checkAction, DESTRUCTIVE_ACTION, SAVE_CONTROL, detectBlock, GENERIC_LINK, removesContentOnly, SWEEP_SKIP, type SafetyContext } from './appSafety.js'
import { isClearableBlock, TIME_LIMIT_REASON } from './appSafetyBlock.js'
import { endWait, mayWait, startWait } from './liveRun.js'
import { isInbox, isSafetyPlaceLink, isSectionTitle, isSettingsEntryLink, isSettingsLink, isSettingsMenuEntry, isSettingsPage } from './appSafetyNav.js'
import { plain } from './appSafetyText.js'
import { nextReportFlow, reportDetail, type ReportFlow } from './appReportFlow.js'
import { wasStillLoading, type AppSession, type AppSessionPool } from './appSession.js'
import { asClause, asksToLogIn, createSignInWatch, credentialRefusal, mayHaveSent, unusableReason } from './appSignInWatch.js'
import {
  detectChange,
  FINISHED_TOO_EARLY,
  isAiFinish,
  ON_OFF_CHANGE_ROLES,
  pathOf,
  recordStep,
  sweepDetail,
  SYSTEM_STEP,
  touchesSetting,
  unknownChange,
  type DetectedChange,
  type StepContext,
  type StepInput,
} from './appSteps.js'
import { wayPast } from './coveringPage.js'
import type { AgentAccount, AppAction, AppChange, AppElement, AppSource, AppStep, AppView, StoppedBy } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { APP_MAX_AUTO_OPEN_STEPS, APP_MAX_HELP_SEARCHES, APP_MAX_SIGN_IN_STEPS, APP_TOUR_MAX_SECTIONS, APP_MAX_TOKENS_PER_RUN, APP_STALLED_STEPS_BEFORE_STOP, LOOK_MAX_READ_ON, APP_UNREADABLE_REPLIES_BEFORE_STOP, SECOND_LOOK_MS } from './config.js'
import type { EvidenceRepository, ScreenshotStore } from './repository.js'
import type { TokenMeter } from './runnerAssess.js'
import type { StopReason } from './runnerFinish.js'
import { searchPlanFor } from './appSearchPlan.js'
import { helpLinksOf, withHelpLinks, type HelpLink } from './appHelpLinks.js'
import { isGroqLimit, safeMessage } from './runnerShared.js'

/** How a settings section opens in place on its page: a tab, a collapsed section that expands, or a button that opens a pop-up. */
type SectionKind = 'tab' | 'expand' | 'popup'

/** The kind of in-place section a control of a settings page opens, from signals every web page uses; null for anything else. */
function sectionKindOf(el: AppElement): SectionKind | null {
  if (el.role === 'tab') return 'tab'
  if (el.role !== 'button') return null
  if (el.state.expanded === false) return 'expand'
  if (el.state.opensPopup === true) return 'popup'
  return null
}

/** What came of opening a section of the settings walk. 'again': the page asked to log in, so the section is opened once more when the account is signed in. */
type Walked = 'opened' | 'not_opened' | 'again'

export interface CheckInput {
  run: { id: string; projectId: string }
  /** Null: the settings walk (`tour`) alone, which belongs to no checklist item. */
  item: AssessItem | null
  platform: string
  accounts: AgentAccount[]
  app: AppSource
  pool: AppSessionPool
  /** Changes earlier checks could not put back. */
  leftChanged: AppChange[]
  meter: TokenMeter
  signal: AbortSignal
  /** The number of the first step. Default 1. A run that saves an app's screens numbers its steps through. */
  firstPosition?: number
  /** Called after each recorded step, with its position. */
  onStep?: (position: number) => Promise<void>
  /** Called with each page the check saves. */
  onView?: (view: AppView) => void
  /** The accounts that were signed in when they were last looked at, by id. One the app asks to log in is signed in, or needs a person. */
  connected?: ReadonlySet<string>
  /** Every account must be signed in: one that isn't is signed in or set aside, and no page it sees signed out is saved. */
  mustBeSignedIn?: boolean
  /** The run memory: screens earlier items of this run saved, one line each, for the explorer. */
  seenScreens?: string[]
  /** Those screens were judged for this item already, and left it open: a finish that comes before the check has looked anywhere is refused once. */
  seenAreJudged?: boolean
  /** The platform's own pages answer the item already: the check looks for it in the app itself. */
  isClaimed?: boolean
  /** The settings sections and pages earlier items of this run opened (keyed per account): the sweep goes on from there. */
  sweptSettings?: ReadonlySet<string>
  /** Called when the check starts using another test account's session: the live view follows it. */
  onAccount?: (accountId: string) => void
  /**
   * Before the AI's first step, SafetyAudit itself opens every settings section of each test account (untouched accounts first) and records
   * a full sweep per account, so a "no" can rest on it. Only pages are opened; nothing is switched or saved. Needs autoOpenSettings.
   */
  tour?: boolean
  /**
   * More pages to open for each account once its settings walk is done and written down, such as the app's main pages. Asked with the
   * paths the account has seen or tried so far. Each is opened as the walk opens a page, with what it leads to in the settings.
   */
  pagesAfterWalk?: (opened: ReadonlySet<string>) => readonly string[]
  /** Whether each account's deletion and data-download screens are read last, without sending anything (see appLookOnly.ts). */
  looksAtDataRights?: boolean
}

export interface CheckDeps {
  repo: EvidenceRepository
  screenshots: ScreenshotStore
  appRepo: AppRepository
  decideStep: DecideStep
  apiKey: string
  model: string
  maxSteps?: number
  tokenCap?: number
  /** This item's share of the run's tokens (see appBudget.ts): at this meter reading the check ends as when out of steps, and is judged. */
  itemTokenLimit?: number
  /** Sign an account in by itself when its sign-in page shows after a switch, so the AI spends no steps on it. Off by default. */
  autoSignIn?: boolean
  /** Asked before any login name or password is typed, and told what came of it. Without it, an account may be signed in any number of times. */
  passwordGate?: PasswordGate
  /** How long the app may take to answer a sign-in that was sent. Default 0: the first page read after the click decides. */
  signInWaitMs?: number
  /** The app's start page as visitors get it (createVisitorPage). Without it, only a plain "Log in" counts as one for visitors. */
  visitorPage?: () => Promise<AppView | null>
  /** How long after an account's page asked to log in it is looked at again. Defaults to SECOND_LOOK_MS. */
  secondLookMs?: number
  /** When the AI is about to finish, open the settings pages it saw a link to but never opened. Off by default. */
  autoOpenSettings?: boolean
  /**
   * Wait this long for a bot check or captcha to clear before stopping. It may clear by itself, or a person may
   * clear it: in the auditor's own Chrome window ('own_chrome', the default) or in the live view of a website run
   * ('live_view'); the AI never does. 'nobody': only a check that clears by itself is waited for, and no person is asked.
   * Off when not given: the check stops at once.
   */
  blockWait?: { maxMs: number; pollMs: number; where?: 'own_chrome' | 'live_view' | 'nobody' }
  /** The settings tour's limit of sections per account; APP_TOUR_MAX_SECTIONS when not given. */
  tourMaxSections?: number
  /** Searches help pages with SafetyAudit's own signed-out reader, for the search_help action. Without it, that action is refused. */
  searchHelp?: (text: string, startUrls: string[]) => Promise<{ read: Array<{ url: string; title: string | null }> }>
}

const BLOCK_CLEARED = 'A bot check showed; it cleared (a person may have solved it) and the check carried on.'
const BLOCK_CLEARED_BY_PERSON = 'A bot check showed; a person on the project cleared it in the live view, and the check carried on.'
const BLOCK_CLEARED_BY_ITSELF = 'A bot check showed and cleared by itself.'

/** How long the wait is, in words. */
const waitWords = (ms: number): string => (ms >= 60_000 ? `${Math.round(ms / 60_000)} minute(s)` : `${Math.round(ms / 1000)} seconds`)

/** The waiting step's text: what the page asks, and where the person finishes it. SafetyAudit never does it, and never types a code. */
const waitingDetail = (block: string, maxMs: number, where: 'own_chrome' | 'live_view'): string =>
  where === 'live_view'
    ? `Waiting for you: ${block} Clear it in the live view in SafetyAudit's run panel; the check waits up to ${waitWords(maxMs)}, then carries on or stops.`
    : `Waiting for you: ${block} Finish it in the audit Chrome window (read any code on your phone or in another browser: other tabs of that window only open the app during a run); the check waits up to ${waitWords(maxMs)}, then carries on or stops.`

export interface CheckOutcome {
  steps: AppStep[]
  changes: AppChange[]
  finished: boolean
  evidenceSteps: number[]
  stoppedBy: StoppedBy | null
  /** 'error': the AI failed in a way other than a limit, which ends only this check. */
  stop: StopReason | 'error' | null
  /** The help, safety and policy links the pages showed, for SafetyAudit to read after the check (never the AI). */
  helpLinks: HelpLink[]
  /** The settings sections and pages opened so far in the run, this check's included, for the next item's sweep. */
  sweptSettings: ReadonlySet<string>
}

export { REPEATED_ACTION } from './appRepeat.js'

export { SIGN_IN_CONTROL } from './appFields.js'

const UNREADABLE = "The AI's reply could not be read."
const ASKED = 'asked the AI for the next step'
const PAGE_UNREADABLE = 'The app page could not be read, so the check stopped.'
const READ_PAGE = 'read the page'
const PLANNED_SEARCH = 'planned the search'
const SWEPT_SETTINGS = 'checked the settings sections'
const HELP_SEARCH_LIMIT = `The help pages were already searched ${APP_MAX_HELP_SEARCHES} times in this check, the limit. Use what was found, or look in the app.`
const NO_HELP_SEARCH = 'Help pages cannot be searched in this check.'
const NO_SEARCH_BOX = 'No help page with a search box was found, so nothing was read.'
const NO_HELP_PAGE_YET = "No help page of the app is known yet. Open the app's Help or Safety Center link first; then its pages can be searched."
/** Failed reads of the session's page in a row that end the check: the AI is not asked about pages it cannot see. */
const UNREADABLE_PAGES_BEFORE_STOP = 2
/** Why an account is set aside after its pages could not be read that many times in a row. */
const PAGES_UNREADABLE_REASON = 'its pages could not be loaded on this server'
/** Done steps needed after the first sign-in before a finish is accepted at once. */
const DONE_STEPS_BEFORE_FINISH = 3
/** Stored as the action of a step the AI did not choose: an unreadable reply, or a page that stopped the check. */
const NO_ACTION: AppAction = { type: 'finish', observations: '', evidenceSteps: [] }

const LOCKED_OUT_REASON = 'the app says there were too many sign-in attempts'

function tokensOf(err: unknown): number {
  const tokens = (err as { tokensUsed?: unknown } | null)?.tokensUsed
  return typeof tokens === 'number' ? tokens : 0
}

function sameLabel(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

export function leftChangedLine(change: AppChange): string {
  return `${change.accountLabel}: "${change.control}" on ${pathOf(change.pageUrl)} is ${change.after} (was ${change.before})`
}

/** `opts.typed`: every text the AI typed in this check, so that the page repeating one is not quoted as its message (ruling A20). */
function doneDetail(change: DetectedChange | null, opts: PageDetailOptions, before: AppView | null, after: AppView | null, afterUrl: string): string {
  if (change !== null) {
    if (change.chosen !== undefined) return `"${change.chosen}" is now on`
    return ON_OFF_CHANGE_ROLES.includes(change.role) ? `"${change.control}" is now ${change.after}` : `"${change.control}" set to "${change.after}"`
  }
  return pageDetail(before, after, afterUrl, opts)
}

/** A button that opens the app's main menu, where some apps keep the only way to settings. */
const MENU_OPENER = /^\s*(?:more|menu|main menu|open (?:settings |main )?menu)\s*$/i

export async function runCheck(input: CheckInput, deps: CheckDeps): Promise<CheckOutcome> {
  const { item, pool, meter, signal } = input
  const plan = item === null ? null : searchPlanFor(item, input.accounts)
  const maxSteps = deps.maxSteps ?? plan?.maxSteps ?? 0
  const tokenCap = deps.tokenCap ?? APP_MAX_TOKENS_PER_RUN
  const firstPosition = input.firstPosition ?? 1
  const visitorPage = deps.visitorPage ?? (async () => null)
  const stepCtx: StepContext = { run: input.run, itemId: item?.id ?? null, repo: deps.repo, screenshots: deps.screenshots, appRepo: deps.appRepo }

  // The loop's state: every collection is replaced, never changed in place.
  let steps: readonly AppStep[] = []
  let changes: readonly AppChange[] = []
  let account: AgentAccount | null = null
  let view: AppView | null = null
  let unreadableInARow = 0
  /** Per account, its failed page reads in a row; replaced, never changed in place. */
  let unreadPages: ReadonlyMap<string, number> = new Map()
  const unreadOf = (accountId: string): number => unreadPages.get(accountId) ?? 0
  const setUnread = (accountId: string, count: number): void => {
    unreadPages = new Map(unreadPages).set(accountId, count)
  }
  /** Steps that signed an account in: they are not counted against the step limit, up to APP_MAX_SIGN_IN_STEPS. */
  let signInSteps = 0
  /** Steps in a row that were refused or failed: they add no evidence. */
  let stalledInARow = 0
  /** Per account, the path where the last password was filled: a sign-in that stays there failed. */
  let loginPaths: ReadonlyMap<string, string> = new Map()
  /** Accounts with a password filled that no click has sent yet: their Continue or Next sends the sign-in form. */
  let passwordWaiting: ReadonlySet<string> = new Set()
  /** What the app answers to the sign-ins this check sends. */
  const signIns = createSignInWatch({
    pool,
    gate: deps.passwordGate,
    onLogInPath: (who, at) => loginPaths.get(who.id) === pathOf(at.url),
    read: () => readView(),
    waitMs: deps.signInWaitMs,
    signal,
  })
  /** An account was seen signed in at some point of the check, so what it saw can be judged. */
  let wasSignedIn = false
  /** Accounts signed out by the app during their settings walk: each section left would show the same sign-in form. */
  let walkEnded: ReadonlySet<string> = new Set()
  /** The accounts looked at once in this check, when it first used them (see `arrive`). */
  let arrived: ReadonlySet<string> = new Set()
  /** The sections of the walk that showed a page visitors get too, while the start page then showed the account signed in: opened once more. */
  let openedTwice: ReadonlySet<string> = new Set()
  /** Whether a page visitors get too is taken for theirs: during the tour and the walk, where the start page is then asked. */
  let doubtsPages = false
  /** Per change, the form or dialog of its control, to tell which Save button saves it. */
  let changeGroups: ReadonlyMap<string, string | null> = new Map()
  /**
   * For the early-finish rule: the path reached right after the first sign-in (or, before any sign-in,
   * after the first account switch), the done steps since, and the paths they reached.
   */
  let landing: string | null = null
  let signedIn = false
  let doneSinceLanding = 0
  let pathsSinceLanding: ReadonlySet<string> = new Set()
  let earlyFinishRefused = false
  /**
   * The settings sections seen (key to the section), the keys opened, and the free steps spent opening the rest. A section is a
   * linked settings page, or a tab of a settings page that holds every section on one page (a single /setting page, say), clicked on that page.
   */
  // `place` marks a family or wellbeing page found outside settings: opened by the sweep, but not a settings section.
  let settingsLinks: ReadonlyMap<string, { name: string; url: string; tab?: SectionKind; place?: true }> = new Map()
  let seenPaths: ReadonlySet<string> = new Set(input.sweptSettings ?? [])
  /** The settings pages the sweep tried to open: tried once, and counted as opened only when the page loaded. */
  let triedPaths: ReadonlySet<string> = new Set(input.sweptSettings ?? [])
  let autoOpenSteps = 0
  /** autoOpenSteps at which the sweep stops: APP_MAX_AUTO_OPEN_STEPS for the AI's check, a higher limit during the tour. */
  let openLimit = APP_MAX_AUTO_OPEN_STEPS
  /** Steps of the settings tour not counted already as sign-in or sweep steps (switches, the start page): not counted against the limit. */
  let tourSteps = 0
  /** The step noting an account the item needs and the check lacks: not counted against the limit. */
  let noteSteps = 0
  /** Help-centre searches made in this check (the search_help action). */
  let helpSearches = 0
  /** The help links seen on the pages so far. */
  let helpLinks: readonly HelpLink[] = []
  /** The settings links left out of the sweep (path to name), and the accounts whose full-sweep record was made. */
  let skippedSettings: ReadonlyMap<string, string> = new Map()
  let sweptAccounts: ReadonlySet<string> = new Set()
  /** The sweep's last click opened a pop-up section, which may still cover the page. */
  let sweptPopup = false
  /** The settings walk is done and written down: running out of time after it costs only what comes after. */
  let isWalkOver = false
  /** The way to the deletion and download screens (key to its name and page), noted during the walk. */
  let dataRights: ReadonlyMap<string, { name: string; url: string }> = new Map()
  /** The block page that stopped the check, once one did. */
  let blockedAt: { url: string; detail: string } | null = null
  /** Per link outside the settings area, the settings pages (paths) that showed it: on two, it is a menu entry. */
  let menuSightings: ReadonlyMap<string, ReadonlySet<string>> = new Map()
  /** The last step when it was a done action: an identical action next, on an unchanged page, is refused. */
  let lastDone: DoneAction | null = null
  /** Done actions that changed nothing, with their page and account: the same action again by that account on that same page is refused. */
  let deadEnds: ReadonlyArray<{ accountId: string | null; done: DoneAction }> = []
  const deadEndsOf = (accountId: string | null): DoneAction[] => deadEnds.filter((d) => d.accountId === accountId).map((d) => d.done)
  /** Clicks that showed nothing new (account, page address, control), with their step: the same click there again is refused. */
  /** What each address showed when the AI opened it, by account. */
  let openings: ReadonlyMap<string, Opening> = new Map()
  let nothingNew: ReadonlyMap<string, { step: number; reading: string }> = new Map()
  const nothingNewKey = (url: string, el: AppElement): string => `${account?.id ?? ''}|${url}|${labelOf(el)}`
  /** Per account, the fields this check filled (a fill or a typed text), by path, form and label: for the repeat hint. */
  let filledFields: ReadonlyMap<string, ReadonlySet<string>> = new Map()

  const outcome = (extra: Partial<CheckOutcome> = {}): CheckOutcome => ({
    steps: [...steps],
    changes: [...changes],
    finished: false,
    evidenceSteps: [],
    stoppedBy: null,
    stop: null,
    helpLinks: [...helpLinks],
    sweptSettings: new Set(seenPaths),
    ...extra,
  })
  const session = (): AppSession | null => (account === null ? null : pool.get(account.id))
  /** Every test account was set aside for the run: nothing more can be opened. */
  const noAccountLeft = (): boolean => input.accounts.length > 0 && input.accounts.every((a) => pool.stateOf(a.id).unusable !== null)
  await pool.resetAll()
  // A report flow opened on another test account's content: its final button is refused; a sent report stops the run.
  let reportFlow: ReportFlow | null = null
  let reportFiled = false
  const safety = (): SafetyContext => ({
    accounts: input.accounts,
    currentAccount: account,
    appUrl: input.app.appUrl,
    loginDomains: input.app.loginDomains,
    reportFlow,
  })

  /** An account that must be signed in, or that was when it was last looked at. */
  const shouldBeSignedIn = (who: AgentAccount): boolean => deps.autoSignIn === true && (input.mustBeSignedIn === true || input.connected?.has(who.id) === true)

  /** Whether a page may be saved as the account's. Where every account must be signed in, one of an account that isn't may not, unless it stopped the check. */
  async function isOwnPage({ view: shown, blocked }: Pick<StepInput, 'view' | 'blocked'>): Promise<boolean> {
    if (input.mustBeSignedIn !== true || shown === null || blocked === true) return true
    if (account === null || !pool.isSignedIn(account.id) || isLogInPage(shown)) return false
    return !doubtsPages || !(await isVisitorsPage(shown, visitorPage))
  }

  async function record(step: Omit<StepInput, 'position' | 'account'>): Promise<AppStep> {
    lastDone = null
    const kept = (await isOwnPage(step)) ? step : { ...step, view: null, screenshot: null, describedOn: step.describedOn ?? step.view }
    const saved = await recordStep(stepCtx, { ...kept, account, position: firstPosition + steps.length })
    steps = [...steps, saved]
    if (kept.view !== null) input.onView?.(kept.view)
    await input.onStep?.(saved.position)
    return saved
  }

  /** The page of the current session, with its address as the session shows it. Null when there is none. */
  async function readView(): Promise<AppView | null> {
    const current = session()
    if (current === null) {
      // An account in use whose session is gone is a page that cannot be read; no account yet is not.
      if (account !== null) setUnread(account.id, unreadOf(account.id) + 1)
      return null
    }
    try {
      const read = await current.read()
      setUnread(current.account.id, 0)
      return { ...read, url: current.currentUrl() }
    } catch (err) {
      setUnread(current.account.id, unreadOf(current.account.id) + 1)
      console.error(`[appCheck] run ${input.run.id}: could not read the page of ${current.account.label}`, err instanceof Error ? err.name : 'error')
      return null
    }
  }

  const pathKey = (url: string): string => `${pathOf(url)}\u0001`
  const fieldKey = (field: AppElement, at: AppView): string => `${pathKey(at.url)}${field.groupId ?? ''}\u0001${labelOf(field) ?? ''}`

  /** Forgets the fields filled for the account on the page at `url`: its form was sent or left. */
  function forgetFilled(url: string, who: AgentAccount): void {
    const keys = filledFields.get(who.id)
    if (keys === undefined) return
    const kept = new Set([...keys].filter((key) => !key.startsWith(pathKey(url))))
    filledFields = new Map(filledFields).set(who.id, kept)
  }

  /** Whether this check filled the field, on this page, for the account in use. */
  function wasFilled(field: AppElement, at: AppView | null): boolean {
    if (account === null || at === null) return false
    return filledFields.get(account.id)?.has(fieldKey(field, at)) === true
  }

  function noteFilled(field: AppElement, at: AppView, who: AgentAccount): void {
    const keys = new Set(filledFields.get(who.id) ?? []).add(fieldKey(field, at))
    filledFields = new Map(filledFields).set(who.id, keys)
  }

  /** Notes a done step for the early-finish rule. */
  function noteExplored(url: string, kind: 'sign-in' | 'switch' | 'other'): void {
    const path = pathOf(url)
    if (kind === 'sign-in' && !signedIn) {
      signedIn = true
      landing = path
      doneSinceLanding = 0
      pathsSinceLanding = new Set()
      return
    }
    if (landing === null) {
      if (kind === 'switch') landing = path
      return
    }
    doneSinceLanding += 1
    pathsSinceLanding = new Set(pathsSinceLanding).add(path)
  }

  /** Another page than the landing page was opened; a sign-in page (where a password was filled) does not count. */
  function leftLanding(): boolean {
    const signInPaths = new Set(loginPaths.values())
    return [...pathsSinceLanding].some((path) => path !== landing && !signInPaths.has(path))
  }

  /** Per account: what one account has seen or opened says nothing about what another one would show. */
  const accountKey = (path: string): string => `${account?.id ?? ''}|${path}`
  /** The key of a section opened in place on a settings page (a tab, a collapsed section, a pop-up): its page's path and its name. */
  const tabKey = (pageUrl: string, name: string): string => accountKey(`${pathOf(pageUrl)}#tab:${name.trim().toLowerCase()}`)

  /**
   * The links of a settings page's own menu that lead outside the settings area, such as a "Filters" entry at /filters:
   * a same-site link counts once two settings pages have shown it, as a sidebar does. The app's start page never counts.
   */
  function menuEntriesOf(at: AppView): AppElement[] {
    const here = pathOf(at.url)
    // A generic name such as "Go there" or "Learn more" names no place, however often it repeats.
    const candidates = at.elements.filter(
      (el) => el.href !== null && isSettingsMenuEntry(el, at) && !isSettingsLink(el, at) && !GENERIC_LINK.test(el.name) && pathOf(new URL(el.href, at.url).href) !== '/',
    )
    const next = new Map(menuSightings)
    for (const el of candidates) {
      const key = accountKey(pathOf(new URL(el.href as string, at.url).href))
      next.set(key, new Set(next.get(key) ?? []).add(here))
    }
    menuSightings = next
    return candidates.filter((el) => (next.get(accountKey(pathOf(new URL(el.href as string, at.url).href)))?.size ?? 0) >= 2)
  }

  /** Notes the settings pages this page links to, and that this page has been seen, for the account in use. */
  function noteSettingsLinks(at: AppView): void {
    helpLinks = withHelpLinks(helpLinks, helpLinksOf(at))
    // What a visitor sees at a page's address is not that page, and the settings it links to are not the account's own: a "no" may not rest on them.
    const visitors = looksLikeVisitorsPage(at)
    if (!visitors) seenPaths = new Set(seenPaths).add(accountKey(pathOf(at.url)))
    // Family and wellbeing places count wherever they are linked, as an app may keep its safety features outside settings.
    const inSettings = visitors ? [] : [...at.elements.filter((el) => isSettingsLink(el, at) || isSettingsEntryLink(el, at)), ...menuEntriesOf(at)]
    const places = at.elements.filter((el) => isSafetyPlaceLink(el, at) && !inSettings.includes(el))
    // A link whose name sounds destructive is never opened by the sweep, but it is named as skipped. A settings section that only
    // speaks of removing content ("Automated post deletion") is opened to be read, when its address opens: the rules refuse any click
    // on it. A family or wellbeing link outside settings gets no such exception.
    if (!visitors) {
      noteSettingsTabs(at)
      const ways = dataRightsIn(at).map((el) => [accountKey(el.name.trim().toLowerCase()), { name: el.name, url: at.url }] as const)
      dataRights = new Map([...ways, ...dataRights])
    }
    const found = [...inSettings.map((el) => ({ el, section: true })), ...places.map((el) => ({ el, section: false }))].filter(({ el }) => el.href !== null)
    if (found.length === 0) return
    const next = new Map(settingsLinks)
    const skipped = new Map(skippedSettings)
    for (const { el, section } of found) {
      const url = new URL(el.href as string, at.url).href
      const key = accountKey(pathOf(url))
      const readOnly = section && removesContentOnly(el.name) && addressOpens(url, at.url)
      const destructive = DESTRUCTIVE_ACTION.test(plain(el.name)) && !readOnly
      if (SWEEP_SKIP.test(el.name) || SWEEP_SKIP.test(pathOf(url)) || destructive || (isInbox(el) && !isSettingsLink(el, at))) skipped.set(key, el.name)
      else if (!next.has(key)) next.set(key, section ? { name: el.name, url } : { name: el.name, url, place: true })
    }
    settingsLinks = next
    skippedSettings = skipped
  }

  /**
   * Notes the tabs of a settings page as sections, as links to settings pages are: the tab shown (selected) counts as seen. A tab
   * whose name sounds destructive, or that the sweep skips, is named as skipped and never clicked.
   */
  function noteSettingsTabs(at: AppView): void {
    if (!isSettingsPage(at)) return
    const sections = at.elements.flatMap((el) => {
      const kind = sectionKindOf(el)
      return kind === null || el.name.trim() === '' ? [] : [{ el, kind }]
    })
    if (sections.length === 0) return
    const next = new Map(settingsLinks)
    const skipped = new Map(skippedSettings)
    let seen = seenPaths
    for (const { el, kind } of sections) {
      const key = tabKey(at.url, el.name)
      if (SWEEP_SKIP.test(el.name) || DESTRUCTIVE_ACTION.test(plain(el.name)) || !isSectionTitle(el) || isInbox(el)) skipped.set(key, el.name)
      else if (!next.has(key)) next.set(key, { name: el.name, url: at.url, tab: kind })
      // A tab shown, or a section already open, counts as seen.
      if (el.state.selected === true || el.state.expanded === true) seen = new Set(seen).add(key)
    }
    settingsLinks = next
    skippedSettings = skipped
    seenPaths = seen
  }

  /**
   * What came of the walk's last step, for the section `key`. The app's log-in in its place ends the walk of that account: the section
   * counts as not opened, so nothing says that every section was seen. An account that should be signed in is looked at on the start
   * page first, and signed in there if need be: its walk ends only when it was set aside.
   */
  async function walked(key: string): Promise<Walked> {
    const who = account
    // It may have moved to another address; a refused or failed opening stays uncovered.
    const result = steps.at(-1)?.outcome === 'done' ? 'opened' : 'not_opened'
    if (view === null || who === null) return result
    if (!shouldBeSignedIn(who)) {
      if (!showsSignInForm(view)) return result
      walkEnded = new Set(walkEnded).add(who.id)
      return 'again'
    }
    if (openedTwice.has(key)) return isLogInPage(view) ? 'not_opened' : result
    if (!(await isVisitorsPage(view, visitorPage))) return result
    openedTwice = new Set(openedTwice).add(key)
    await openStartPage()
    autoOpenSteps += 1
    if (pool.stateOf(who.id).unusable !== null) walkEnded = new Set(walkEnded).add(who.id)
    return 'again'
  }

  /** Opens a page of the settings walk. */
  async function openInWalk(url: string, key: string): Promise<Walked> {
    await act({ type: 'open_link', url })
    autoOpenSteps += 1
    return walked(key)
  }

  /** Clicks a settings tab, on its page (opened first when the page in view is another one). */
  async function openTab(tab: { name: string; url: string; tab?: SectionKind }, key: string): Promise<Walked> {
    // A pop-up the sweep opened may cover the page: the page is opened again to close it before the next section.
    const popupOpen = sweptPopup
    sweptPopup = false
    const isReopened = view === null || popupOpen || pathOf(view.url) !== pathOf(tab.url)
    if (isReopened) {
      const page = await openInWalk(tab.url, key)
      if (page !== 'opened') return page
      if (autoOpenSteps >= openLimit) return 'not_opened'
    }
    const wanted = tab.name.trim().toLowerCase()
    const find = (): AppElement | undefined => view?.elements.find((e) => sectionKindOf(e) === (tab.tab ?? 'tab') && e.name.trim().toLowerCase() === wanted)
    const el = find()
    if (el === undefined) return 'not_opened'
    await act({ type: 'click', ref: el.ref })
    autoOpenSteps += 1
    // A menu that opened as a section may cover the next one: opening the page again closes it.
    if (steps.at(-1)?.outcome === 'failed' && !isReopened && autoOpenSteps + 1 < openLimit) {
      const page = await openInWalk(tab.url, key)
      const again = find()
      if (page !== 'opened' || again === undefined) return page === 'opened' ? 'not_opened' : page
      await act({ type: 'click', ref: again.ref })
      autoOpenSteps += 1
    }
    sweptPopup = (tab.tab ?? 'tab') === 'popup'
    return walked(key)
  }

  const unopenedKeys = (): string[] => [...settingsLinks.keys()].filter((key) => key.startsWith(accountKey('')) && !seenPaths.has(key))
  const hasUnopenedSettings = (): boolean => unopenedKeys().length > 0
  const untriedKeys = (): string[] => (account !== null && walkEnded.has(account.id) ? [] : unopenedKeys().filter((key) => !triedPaths.has(key)))
  const hasUntriedSettings = (): boolean => untriedKeys().length > 0
  /** True when a real settings section (not only a family or safety page) is still to be tried. */
  const hasUntriedSections = (): boolean => untriedKeys().some((key) => settingsLinks.get(key)?.place !== true)

  /**
   * Opens, without asking the AI, the settings pages that pages seen link to and that the account in use never opened,
   * so the answer is not missed for a page the AI did not think to open. Each goes through the same safety rules and is recorded.
   */
  async function openSettingsByItself(): Promise<void> {
    const who = account
    const doubtedPages = doubtsPages
    // One at a time, because a page opened here may link to more settings pages.
    for (let next = untriedKeys()[0]; next !== undefined; next = untriedKeys()[0]) {
      if (signal.aborted || autoOpenSteps >= openLimit || account !== who) return
      const link = settingsLinks.get(next)
      triedPaths = new Set(triedPaths).add(next)
      if (link === undefined) continue
      doubtsPages = !openedTwice.has(next)
      const result = await (link.tab !== undefined ? openTab(link, next) : openInWalk(link.url, next))
      doubtsPages = doubtedPages
      if (result === 'opened') seenPaths = new Set(seenPaths).add(next)
      // Signed in again, the account's walk goes on with the section that met the log-in.
      else if (result === 'again') triedPaths = new Set([...triedPaths].filter((key) => key !== next))
      if (view !== null) noteSettingsLinks(view)
      // A block page ends the sweep: the check stops there, as it does for the AI's own steps.
      if (view !== null && detectBlock(view) !== null) return
    }
  }

  /** When the page in view is a block page, records the stop and returns true: the check ends there. */
  async function stoppedByBlock(): Promise<boolean> {
    const block = view === null ? null : detectBlock(view)
    if (view === null || block === null) return false
    await record({ action: NO_ACTION, outcome: 'blocked', detail: block, refusalReason: null, view, screenshot: await shoot(), blocked: true })
    blockedAt = { url: view.url, detail: block }
    return true
  }

  /**
   * With automatic opening on, records once that every settings page linked for the account in use was opened (or skipped as it could stop the
   * check), with the names of each. Recorded with the current page, so the judge reads it among the step lines.
   */
  async function recordFullSweep(): Promise<void> {
    if (!deps.autoOpenSettings || account === null || sweptAccounts.has(account.id) || signal.aborted || hasUnopenedSettings()) return
    const mine = (links: ReadonlyMap<string, unknown>) => [...links.keys()].filter((key) => key.startsWith(accountKey('')))
    const opened = mine(settingsLinks).map((key) => settingsLinks.get(key)?.name ?? '')
    // Family or safety pages alone are no settings sweep (a signed-out visitor sees only those): a "no" may not rest on them.
    if (!mine(settingsLinks).some((key) => settingsLinks.get(key)?.place !== true)) return
    const skipped = mine(skippedSettings).map((key) => skippedSettings.get(key) ?? '')
    sweptAccounts = new Set(sweptAccounts).add(account.id)
    await record({ action: SYSTEM_STEP, outcome: 'done', detail: sweepDetail([...new Set(opened)], [...new Set(skipped)]), refusalReason: null, view, screenshot: null, description: SWEPT_SETTINGS })
  }

  /** Why a finish is refused, or null when it may go through: once when it comes before the check has explored. Never on the last step allowed, nor when earlier items saw screens. */
  function finishRefusal(): string | null {
    if (earlyFinishRefused || stepsUsed() + 1 >= maxSteps) return null
    // Earlier items of the run saved screens the judge reads too: the AI may finish at once when they answer the item.
    if (input.seenAreJudged !== true && (input.seenScreens ?? []).length > 0) return null
    if (doneSinceLanding < DONE_STEPS_BEFORE_FINISH || !leftLanding()) {
      earlyFinishRefused = true
      return FINISHED_TOO_EARLY
    }
    return null
  }

  /**
   * With waiting on, at a block page: records that the check waits for the person and prints it, then waits for the page to clear,
   * re-reading it. When it clears, records that and view is the page behind it. With nobody to wait for, only the clearing is recorded.
   */
  async function waitOutBlock(): Promise<void> {
    const block = view === null ? null : detectBlock(view)
    const limits = deps.blockWait
    if (block === null || limits === undefined) return
    // A locked account cannot be cleared on the page; after a wait nobody watched, nobody is there to clear the next one.
    if (!isClearableBlock(block) || !mayWait(input.run.id)) return
    const where = limits.where ?? 'own_chrome'
    if (where === 'nobody') {
      if (!(await waitForBlockToClear(limits))) return
      await record({ action: SYSTEM_STEP, outcome: 'done', detail: BLOCK_CLEARED_BY_ITSELF, refusalReason: null, view, screenshot: await shoot(), description: READ_PAGE })
      return
    }
    const detail = waitingDetail(block, limits.maxMs, where)
    console.warn(`[appCheck] run ${input.run.id}: ${detail}`)
    await record({ action: SYSTEM_STEP, outcome: 'done', detail, refusalReason: null, view, screenshot: await shoot(), description: READ_PAGE })
    startWait(input.run.id, block, limits.maxMs)
    let cleared = false
    let present: { touched: boolean } | null = null
    try {
      cleared = await waitForBlockToClear(limits)
    } finally {
      present = endWait(input.run.id, { cleared })
    }
    if (!cleared) return
    const clearedDetail = present?.touched === true ? BLOCK_CLEARED_BY_PERSON : BLOCK_CLEARED
    await record({ action: SYSTEM_STEP, outcome: 'done', detail: clearedDetail, refusalReason: null, view, screenshot: await shoot(), description: READ_PAGE })
  }

  /** Waits for a block page to clear, re-reading the page. True when it cleared; view is then the page behind it. */
  async function waitForBlockToClear(limits: { maxMs: number; pollMs: number }): Promise<boolean> {
    const deadline = Date.now() + limits.maxMs
    while (Date.now() < deadline && !signal.aborted) {
      // A stopped run ends the pause at once; the loop then gives up.
      await wait(limits.pollMs, signal).catch(() => undefined)
      if (signal.aborted) return false
      const now = await readView()
      if (now !== null && detectBlock(now) === null) {
        view = now
        return true
      }
    }
    return false
  }

  /** Passes on what the page in view answers to a sign-in that was sent. `waited`: a page a person can clear had its time. */
  async function settleSignIn(waited: boolean): Promise<'signed_in' | 'refused' | null> {
    const who = account
    if (who === null || view === null) return null
    const answer = await signIns.settle(who, view, waited)
    if (answer === 'signed_in') {
      wasSignedIn = true
      walkEnded = new Set([...walkEnded].filter((id) => id !== who.id))
    }
    return answer
  }

  /** Waits at a bot check a person may clear. What shows after it is also the app's answer to the sign-in that led there. */
  async function passBlock(): Promise<void> {
    await waitOutBlock()
    if (!signal.aborted) await settleSignIn(true)
  }

  /** Steps counted against the limit: all of them but the sign-in steps. */
  const stepsUsed = (): number => steps.length - signInSteps - autoOpenSteps - noteSteps - tourSteps

  function isSignInStep(action: AppAction): boolean {
    if (action.type === 'switch_account' || action.type === 'fill_credential') return true
    if (action.type !== 'click') return false
    const el = view?.elements.find((e) => e.ref === action.ref) ?? null
    return el !== null && SIGN_IN_CONTROL.test(el.name)
  }

  /** The next field or button of a visible sign-in form, in the order a person fills it. Null when there is nothing to do. */
  function nextSignInAction(at: AppView, who: AgentAccount): AppAction | null {
    if (!asksToLogIn(at, pool.isSignedIn(who.id))) return null
    const password = at.elements.find((e) => e.inputType === 'password')
    if (password === undefined) return null
    const login = at.elements.find((e) => e !== password && isCredentialField(e) && besidePasswordField(e, at))
    if (login !== undefined && !wasFilled(login, at)) return { type: 'fill_credential', ref: login.ref, account: who.label, field: 'login' }
    if (!wasFilled(password, at)) return { type: 'fill_credential', ref: password.ref, account: who.label, field: 'password' }
    const button = signInButtonOf(at.elements.filter((e) => e.groupId === password.groupId))
    return button !== null && SIGN_IN_CONTROL.test(button.name) ? { type: 'click', ref: button.ref } : null
  }

  /**
   * After a switch to an account, or any other step, that ends on its sign-in form, fills it and clicks Sign in without asking the AI.
   * Each step goes through the same safety rules and is recorded like any other. It stops at the first step
   * that is not done, and the AI takes over.
   */
  async function signInByItself(limit = APP_MAX_SIGN_IN_STEPS): Promise<void> {
    if (!deps.autoSignIn || account === null) return
    const who = account
    // A login name, a password and the button.
    for (let i = 0; i < 3 && signInSteps < limit; i++) {
      const next = view === null ? null : nextSignInAction(view, who)
      if (next === null) return
      await act(next as Exclude<AppAction, { type: 'finish' } | { type: 'switch_account' } | { type: 'search_help' }>)
      signInSteps += 1
      if (steps.at(-1)?.outcome !== 'done') return
    }
  }

  /** Nothing can be told about the account now, so nobody is asked to reconnect it. Where every account must be signed in, it isn't used any more in this run. */
  function leaveAlone(who: AgentAccount, why: string): void {
    if (input.mustBeSignedIn === true) pool.markUnusable(who.id, why)
  }

  /**
   * The account's start page is in view, for the first time or after a page that asked to log in. An account that should be signed in
   * is, or is signed in now, or is set aside. Any other one is signed in when its form shows.
   */
  async function arrive(): Promise<void> {
    const who = account
    if (who !== null) arrived = new Set(arrived).add(who.id)
    if (who === null || !shouldBeSignedIn(who)) return signInByItself()
    view ??= await readView()
    if (view === null) return leaveAlone(who, PAGES_UNREADABLE_REASON)
    const seen = await ensureSignedIn({
      view,
      read: async () => {
        const again = await readView()
        view = again ?? view
        return again
      },
      onSignedOut: () => pool.noteSignedIn(who.id, false),
      press: async ({ ref }) => {
        await act({ type: 'click', ref })
        signInSteps += 1
        return view
      },
      signIn: async () => {
        await signInByItself(Infinity)
        return pool.isSignedIn(who.id)
      },
      visitor: visitorPage,
      secondLookMs: deps.secondLookMs ?? SECOND_LOOK_MS,
      signal,
    })
    if (signal.aborted || pool.stateOf(who.id).unusable !== null) return
    // Widened on purpose: the functions above change `view`, which TypeScript's narrowing here cannot see.
    const now = view as AppView | null
    if (now === null) return leaveAlone(who, PAGES_UNREADABLE_REASON)
    // A page that stops the check, such as one that asks for a code, is left to whoever waits at it.
    if (detectBlock(now) !== null) return
    if (seen.state === 'signed_out') return signIns.needsPerson(who, seen.note)
    if (seen.state === 'unsure') return leaveAlone(who, asClause(seen.note))
    pool.noteSignedIn(who.id, true)
    wasSignedIn = true
    if (input.mustBeSignedIn !== true || steps.at(-1)?.pageId !== null) return
    // The page was left out while nobody knew whether the account was signed in.
    await record({ action: SYSTEM_STEP, outcome: 'done', detail: pageDetail(null, now, now.url), refusalReason: null, view: now, screenshot: await shoot(), description: READ_PAGE })
    signInSteps += 1
  }

  /** Waits at a bot check, as passBlock does. Only the page behind one tells whether the account is signed in: it is looked at then. */
  async function passBlockAndArrive(): Promise<void> {
    const wasBlocked = view !== null && detectBlock(view) !== null
    await passBlock()
    if (!wasBlocked || signal.aborted || view === null || detectBlock(view) !== null) return
    if (account === null || !shouldBeSignedIn(account) || isSignedInNow()) return
    await arrive()
    await passBlock()
  }

  /** Asks the app's start page whether the account is still signed in, after a page that asked to log in. */
  async function openStartPage(): Promise<void> {
    await act({ type: 'open_link', url: input.app.appUrl })
    await arrive()
  }

  /** After a step of the AI. `wasIn`: the account was signed in before it. `onForm`: the step was taken on a sign-in form. */
  async function signInAfter({ wasIn, onForm }: { wasIn: boolean; onForm: boolean }): Promise<void> {
    if (steps.at(-1)?.outcome !== 'done') return
    if (wasIn && account !== null && shouldBeSignedIn(account) && !pool.isSignedIn(account.id)) {
      await openStartPage()
      signInSteps += 1
      return
    }
    // A link such as "Log in" on a public start page leads to the form later: sign in there too. Steps taken on the
    // form itself are left to the AI, so a sign-in that failed is not tried again in a loop.
    if (!onForm) await signInByItself()
  }

  const isSignedInNow = (): boolean => account !== null && pool.isSignedIn(account.id)
  const isFirstUse = (): boolean => steps.at(-1)?.outcome === 'done' && account !== null && !arrived.has(account.id)

  const shoot = async (): Promise<Buffer | null> => (await session()?.screenshot()) ?? null

  async function refuse(action: AppAction, reason: string): Promise<void> {
    await record({ action, outcome: 'refused', detail: '', refusalReason: reason, view, screenshot: view === null ? null : await shoot() })
  }

  function accountStatus(a: AgentAccount): AccountStatus {
    const { unusable } = pool.stateOf(a.id)
    const status = unusable !== null ? `unusable: ${unusable}` : pool.get(a.id) !== null ? 'open' : 'not opened'
    return { id: a.id, label: a.label, ageGroup: a.ageGroup, age: a.age, handles: [...a.handles], loginKind: a.loginKind, untouched: a.untouched, session: status }
  }

  function prompt(of: AssessItem, lookFirst: string | undefined): StepPrompt {
    return {
      item: of,
      platform: input.platform,
      accounts: input.accounts.map(accountStatus),
      currentAccount: account?.label ?? null,
      view,
      history: steps.map((s) => s.line),
      leftChanged: input.leftChanged.map(leftChangedLine),
      stepsLeft: maxSteps - stepsUsed(),
      lookFirst,
      seenScreens: input.seenScreens ?? [],
      seenAreJudged: input.seenAreJudged,
      isClaimed: input.isClaimed,
      firstStep: firstPosition,
    }
  }

  async function switchAccount(action: Extract<AppAction, { type: 'switch_account' }>): Promise<void> {
    const target = input.accounts.find((a) => sameLabel(a.label, action.account)) ?? null
    const unusable = target === null ? null : pool.stateOf(target.id).unusable
    if (target !== null && unusable !== null) return refuse(action, unusableReason(target.label, unusable))
    const verdict = checkAction(action, view, safety())
    if (!verdict.allowed) return refuse(action, verdict.reason)
    if (target === null) return refuse(action, 'That test account is not part of this run.')
    try {
      await pool.open(target.id)
    } catch (err) {
      console.error(`[appCheck] run ${input.run.id}: could not open the session of ${target.label}`, err instanceof Error ? err.name : 'error')
      await record({ action, outcome: 'failed', detail: `The session of ${target.label} could not be opened.`, refusalReason: null, view: null, screenshot: null })
      return
    }
    account = target
    input.onAccount?.(target.id)
    reportFlow = null
    view = await readView()
    if (view !== null && signIns.opened(target, view)) wasSignedIn = true
    const detail = view === null ? 'page unchanged' : pageDetail(null, view, view.url)
    await record({ action, outcome: 'done', detail, refusalReason: null, view, screenshot: view === null ? null : await shoot() })
    noteExplored(view?.url ?? pool.get(target.id)?.currentUrl() ?? '', 'switch')
  }

  /**
   * A help-centre search, made by SafetyAudit's own signed-out reader: the app's sessions are not used, so the page in view stays as it
   * was. Recorded with no page; what was read is stored with the run as help pages for the judge.
   */
  async function searchHelpStep(action: Extract<AppAction, { type: 'search_help' }>): Promise<void> {
    const verdict = checkAction(action, view, safety())
    if (!verdict.allowed) return refuse(action, verdict.reason)
    if (deps.searchHelp === undefined) return refuse(action, NO_HELP_SEARCH)
    if (helpSearches >= APP_MAX_HELP_SEARCHES) return refuse(action, HELP_SEARCH_LIMIT)
    // Only help pages: the app's own pages would search the app (people's posts and profiles), not its help.
    const startUrls = [...new Set(helpLinks.map((l) => l.url))]
    if (startUrls.length === 0) return refuse(action, NO_HELP_PAGE_YET)
    helpSearches += 1
    const found = await deps.searchHelp(action.text, startUrls)
    const titles = found.read.map((p) => `"${p.title ?? p.url}"`).join(', ')
    const detail = found.read.length === 0 ? NO_SEARCH_BOX : `read ${found.read.length} help page(s): ${titles}`
    await record({ action, outcome: found.read.length === 0 ? 'failed' : 'done', detail, refusalReason: null, view: null, screenshot: null })
  }

  async function noteChange(change: DetectedChange, at: AppView, el: AppElement, who: AgentAccount): Promise<void> {
    const row = await deps.appRepo.addChange({
      runId: input.run.id,
      itemId: stepCtx.itemId,
      accountId: who.id,
      accountLabel: who.label,
      pageUrl: at.url,
      role: change.role,
      control: change.control,
      before: change.before,
      after: change.after,
      saveControl: null,
    })
    changes = [...changes, row]
    changeGroups = new Map(changeGroups).set(row.id, el.groupId)
  }

  /** A Save-like click on the path of unsaved changes saves them: those in its own form or dialog, or else all of them. */
  async function noteSave(el: AppElement, at: AppView, who: AgentAccount): Promise<void> {
    if (!SAVE_CONTROL.test(el.name)) return
    const unsaved = changes.filter((c) => c.saveControl === null && c.accountId === who.id && pathOf(c.pageUrl) === pathOf(at.url))
    const sameGroup = unsaved.filter((c) => el.groupId !== null && changeGroups.get(c.id) === el.groupId)
    const saved = sameGroup.length > 0 ? sameGroup : unsaved
    for (const change of saved) {
      const updated = await deps.appRepo.updateChange(change.id, { saveControl: el.name })
      changes = changes.map((c) => (c.id === updated.id ? updated : c))
    }
  }

  async function act(asked: Exclude<AppAction, { type: 'finish' } | { type: 'switch_account' } | { type: 'search_help' }>): Promise<void> {
    const before = view
    const action = withNamedRef(asked, before)
    const el = 'ref' in action && action.ref !== undefined ? (before?.elements.find((e) => e.ref === action.ref) ?? null) : null
    const known = account === null ? { unusable: null, isSignedIn: false } : { unusable: pool.stateOf(account.id).unusable, isSignedIn: pool.isSignedIn(account.id) }
    const refusal = credentialRefusal(action, el, before, account, known)
    if (refusal !== null) return refuse(action, refusal)
    const verdict = checkAction(action, before, safety())
    if (!verdict.allowed) return refuse(action, verdict.reason)
    if (isRepeat(lastDone, action, el) || (before !== null && returnsToDeadEnd(deadEndsOf(account?.id ?? null), action, el, pageState(before)))) {
      // Kept, so that the same action a third time is refused too.
      const kept = lastDone
      await refuse(action, repeatRefusal(action, el, before, { account: account?.label ?? null, filled: (field) => wasFilled(field, before) }))
      lastDone = kept
      return
    }
    // Refused only while the page still reads as it did then: once anything on it changed, the click may show something new.
    const shownNothing = action.type === 'click' && el !== null && before !== null ? nothingNew.get(nothingNewKey(before.url, el)) : undefined
    if (shownNothing !== undefined && before !== null && shownNothing.reading === readingOf(before)) return refuse(action, nothingNewRefusal(shownNothing.step))
    const address = action.type === 'open_link' ? (action.url ?? el?.href ?? null) : null
    const openingKey = address === null ? null : `${account?.id ?? ''}|${URL.canParse(address, before?.url) ? new URL(address, before?.url).href : address}`
    const opened = openingKey === null ? undefined : openings.get(openingKey)
    if (opened !== undefined && opened.times >= SAME_OPENINGS) return refuse(action, sameOpeningRefusal(opened.step))
    const current = session()
    const who = account
    if (current === null || who === null) {
      const detail = who === null ? 'No test account is in use.' : `The session of ${who.label} was not available.`
      await record({ action, outcome: 'failed', detail, refusalReason: null, view: null, screenshot: null })
      return
    }
    // Asked last, so that a step refused for another reason uses up no try.
    const mayNotType = action.type === 'fill_credential' ? await signIns.mayType(who, action.field) : null
    if (mayNotType !== null) return refuse(action, mayNotType)
    const result = await current.execute(action)
    const setting = before !== null && touchesSetting(action, before)
    // A setting action may have acted even when it reports failure, so its page is read again if need be (ruling A16).
    const read = (await readView()) ?? (setting ? await readView() : null)
    // A sign-in click sends the form (a failed one shows it again, emptied).
    const signInClick = action.type === 'click' && el !== null && sendsSignIn(el, before, passwordWaiting.has(who.id))
    const sent = signInClick && passwordWaiting.has(who.id) && (result.ok || mayHaveSent(before, read))
    if (sent) {
      signIns.sent(who)
      passwordWaiting = new Set([...passwordWaiting].filter((id) => id !== who.id))
    }
    const after = sent ? await signIns.answered(who, read) : read
    const afterUrl = after?.url ?? current.currentUrl()
    view = after
    const signInAnswered = sent ? await settleSignIn(false) : null
    const change = before === null ? null : after === null ? unknownChange(action, before) : detectChange(action, before, after)
    const report = nextReportFlow(reportFlow, action, el, before, after)
    reportFlow = report.flow
    if (report.filed) reportFiled = true
    if (change !== null && before !== null && el !== null) await noteChange(change, before, el, who)
    if (!result.ok) {
      await record({ action, outcome: 'failed', detail: result.detail, refusalReason: null, view: after, describedOn: before, screenshot: after === null ? null : await shoot() })
      return
    }
    // A new address leaves the form, as sending it does.
    if (before !== null && (signInClick || before.url !== afterUrl)) forgetFilled(before.url, who)
    if ((action.type === 'fill_credential' || action.type === 'type') && before !== null && el !== null) noteFilled(el, before, who)
    if (action.type === 'fill_credential' && action.field === 'password' && before !== null) {
      loginPaths = new Map(loginPaths).set(who.id, pathOf(before.url))
      passwordWaiting = new Set(passwordWaiting).add(who.id)
      signIns.passwordTyped(who)
    }
    let signedInNow = false
    if (action.type === 'click' && el !== null && before !== null) {
      // Still on the login path with a password field showing: the sign-in failed (ruling A18).
      const stillSigningIn = loginPaths.get(who.id) === pathOf(afterUrl) && after?.hasPasswordField === true
      if (signInClick && stillSigningIn && deps.passwordGate === undefined) pool.noteLoginFailure(who.id)
      // A sign-in counts only after a password was filled for the account: a "Log in" link on a public page is not one.
      signedInNow = signInClick && loginPaths.has(who.id) && !stillSigningIn
      await noteSave(el, before, who)
    }
    // The app turning sign-in away for now: the account is not tried again in this run.
    const lockedOut = after !== null && pool.stateOf(who.id).unusable === null && saysSignInLockedOut(after, loginPaths.get(who.id) === pathOf(afterUrl))
    if (lockedOut) pool.markUnusable(who.id, LOCKED_OUT_REASON)
    const typed = [...steps, { action }].flatMap((s) => (s.action.type === 'type' ? [s.action.text] : []))
    const done = reportDetail(doneDetail(change, { typed, stillLoading: wasStillLoading(result) }, before, after, afterUrl), report)
    const setAside = lockedOut || (signInAnswered === 'refused' && deps.passwordGate !== undefined) ? pool.stateOf(who.id).unusable : null
    const detail = setAside === null ? done : `${done}. ${unusableReason(who.label, setAside)}`
    await record({ action, outcome: 'done', detail, refusalReason: null, view: after, describedOn: before, screenshot: after === null ? null : await shoot() })
    // A page still loading may yet change, so the same action again is not a repeat of this one.
    if (before !== null && after !== null && !wasStillLoading(result)) {
      lastDone = { action, label: labelOf(el), before: pageState(before), after: pageState(after) }
      if (isDeadEnd(lastDone)) deadEnds = [...deadEnds, { accountId: account?.id ?? null, done: lastDone }].slice(-DEAD_ENDS_KEPT)
    }
    // Only a click that left the page reading exactly as before: closing a menu also says "page unchanged", but its text went.
    const readsSame = before !== null && after !== null && readingOf(before) === readingOf(after)
    if (action.type === 'click' && el !== null && before !== null && after !== null && readsSame && !isStatefulRole(el.role) && detail === NOTHING_NEW_DETAIL) {
      nothingNew = new Map(nothingNew).set(nothingNewKey(before.url, el), { step: steps.at(-1)?.position ?? steps.length, reading: readingOf(after) })
    }
    if (openingKey !== null && after !== null && !wasStillLoading(result)) openings = new Map(openings).set(openingKey, nextOpening(opened, JSON.stringify(pageState(after)), steps.at(-1)?.position ?? steps.length))
    // A settings tab clicked counts as opened, whether or not the app marks it selected.
    if (action.type === 'click' && el?.role === 'tab' && before !== null && isSettingsPage(before)) seenPaths = new Set(seenPaths).add(tabKey(before.url, el.name))
    noteExplored(afterUrl, signedInNow ? 'sign-in' : 'other')
  }

  /** A block page met in the tour: a bot check is waited out first; one still showing is recorded, and the tour of that account ends. */
  async function tourBlocked(): Promise<boolean> {
    if (view === null || detectBlock(view) === null) return false
    await passBlock()
    const block = view === null ? null : detectBlock(view)
    if (view === null || block === null) return false
    await record({ action: NO_ACTION, outcome: 'blocked', detail: block, refusalReason: null, view, screenshot: await shoot(), blocked: true })
    // The app's daily time limit ends the whole check (and the run): every page after it is blank. A walk alone ends at any block.
    if (block === TIME_LIMIT_REASON || item === null) blockedAt = { url: view.url, detail: block }
    return true
  }

  /**
   * Opens the page's menu buttons ("More", "Menu"), at most two, until one shows a way to settings: some apps keep it only
   * in such a menu. Each click is judged by the usual rules. True when the tour must stop (a block page).
   */
  async function openMenusForSettings(): Promise<boolean> {
    const openers = (view?.elements ?? []).filter((el) => el.href === null && MENU_OPENER.test(el.name) && ['button', 'listitem', 'menuitem'].includes(el.role)).slice(0, 2)
    for (const el of openers) {
      await act({ type: 'click', ref: el.ref })
      if (view !== null) noteSettingsLinks(view)
      if (await tourBlocked()) return true
      if (hasUntriedSections()) break
    }
    return false
  }

  /** Opens the sections left, up to the walk's limit. A block page that clears doesn't end it. True when the tour must stop. */
  async function walkSections(): Promise<boolean> {
    openLimit = autoOpenSteps + (deps.tourMaxSections ?? APP_TOUR_MAX_SECTIONS)
    let wasBlocked: boolean
    do {
      await openSettingsByItself()
      wasBlocked = view !== null && detectBlock(view) !== null
      if (await tourBlocked()) return true
    } while (wasBlocked)
    return false
  }

  /** Opens the pages the run wants besides the settings (see `CheckInput.pagesAfterWalk`). Sections left over at the walk's limit stay left. */
  async function openPagesAfterWalk(): Promise<void> {
    const mine = accountKey('')
    const opened = [...seenPaths, ...triedPaths].filter((key) => key.startsWith(mine)).map((key) => key.slice(mine.length))
    const pages = signal.aborted ? [] : (input.pagesAfterWalk?.(new Set(opened)) ?? [])
    if (pages.length === 0) return
    triedPaths = new Set([...triedPaths, ...untriedKeys()])
    settingsLinks = new Map([...settingsLinks, ...pages.map((url) => [accountKey(pathOf(url)), { name: '', url, place: true }] as const)])
    await walkSections()
  }

  /** Presses a control of a page that is only looked at, and records what it showed. False when it can't go on from there. */
  async function pressInLook(current: AppSession, el: AppElement): Promise<boolean> {
    const before = view
    const action: AppAction = { type: 'click', ref: el.ref }
    const result = await current.execute(action)
    view = await readView()
    const asksProof = view !== null && detectBlock(view) !== null
    const isNew = result.ok && !asksProof && view !== null && (before === null || readingOf(before) !== readingOf(view))
    const shown = isNew ? view : null
    const detail = !result.ok ? result.detail : asksProof ? 'The app asked for a check here, so it was read no further.' : `${LOOKED_ONLY}.`
    await record({ action, outcome: result.ok && !asksProof ? 'done' : 'failed', detail, refusalReason: null, view: shown, describedOn: before, screenshot: shown === null ? null : await shoot() })
    return isNew
  }

  /** Opens the settings again and presses the way to one deletion or download flow, then Continue as far as that leads. */
  async function lookThrough(current: AppSession, way: { name: string; url: string }): Promise<void> {
    await current.gotoInApp(way.url)
    view = await readView()
    const el = view === null || detectBlock(view) !== null ? undefined : dataRightsIn(view).find(({ name }) => name === way.name)
    if (el === undefined) return
    // A step of its own: the clicks to these screens are counted from the page before them.
    await record({ action: { type: 'open_link', url: way.url }, outcome: 'done', detail: '', refusalReason: null, view, screenshot: await shoot() })
    await current.lookOnly(async () => {
      let isNew = await pressInLook(current, el)
      for (let pressed = 0; isNew && pressed < LOOK_MAX_READ_ON && !signal.aborted; pressed += 1) {
        const next = view === null ? null : nextInLook(view)
        if (next === null) return
        isNew = await pressInLook(current, next)
      }
    })
  }

  /** Reads the account's deletion and download screens. What goes wrong here never costs the walk before it. */
  async function lookAtDataRights(who: AgentAccount): Promise<void> {
    const ways = [...dataRights].filter(([key]) => key.startsWith(accountKey(''))).map(([, way]) => way)
    if (ways.length === 0 || signal.aborted) return
    isWalkOver = true
    const wasSignedInBefore = pool.isSignedIn(who.id)
    // As the walk left it, before screens that may ask for the password.
    await pool.saveSignIns()
    for (const way of ways) {
      const current = session()
      if (signal.aborted || current === null) return
      try {
        await lookThrough(current, way)
      } catch (err) {
        console.error(`[appCheck] run ${input.run.id}: could not read the deletion or download screens of ${who.label}`, err instanceof Error ? err.name : 'error')
      }
      // A screen that asks for the password again was taken for the log-in. Whether the app really signed the account out, its settings tell.
      pool.noteSignedIn(who.id, wasSignedInBefore)
      const reopened = await current.gotoInApp(way.url).then(({ blockedReason }) => blockedReason === null, () => false)
      view = reopened ? await readView() : null
      if (view === null || isLogInPage(view) || detectBlock(view) !== null) return
    }
  }

  /** Tours one account's settings: its sections are opened from the page in view, or else from the app's start page. */
  async function tourAccount(who: AgentAccount): Promise<void> {
    await switchAccount({ type: 'switch_account', account: who.label })
    if (account?.id !== who.id) return
    // Only the page behind a bot check tells whether the account is signed in.
    if (shouldBeSignedIn(who) && view !== null && !showsSignInForm(view) && (await tourBlocked())) return
    await arrive()
    if (pool.stateOf(who.id).unusable !== null) return
    if (view !== null) noteSettingsLinks(view)
    if (await tourBlocked()) return
    // A page over the whole app, such as an evening reminder, hides the way to the settings.
    const past = view === null ? null : wayPast(view)
    if (past !== null) await act({ type: 'click', ref: past })
    if (past !== null && view !== null) noteSettingsLinks(view)
    // The page in view first, then the app's start page; on each, a "More" menu is opened if no settings link shows.
    if (!hasUntriedSections() && (await openMenusForSettings())) return
    if (!hasUntriedSections()) {
      await act({ type: 'open_link', url: input.app.appUrl })
      if (view !== null) noteSettingsLinks(view)
      if (await tourBlocked()) return
      if (!hasUntriedSections() && (await openMenusForSettings())) return
    }
    if (await walkSections()) return
    await recordFullSweep()
    await openPagesAfterWalk()
    if (input.looksAtDataRights === true && canOnlyLook()) await lookAtDataRights(who)
  }

  /** The settings tour (see `CheckInput.tour`): untouched accounts first. Its steps cost the AI none of its own. */
  async function runSettingsTour(): Promise<void> {
    const before = { steps: steps.length, signIn: signInSteps, autoOpen: autoOpenSteps }
    const order = [...input.accounts.filter((a) => a.untouched), ...input.accounts.filter((a) => !a.untouched)]
    doubtsPages = true
    for (const who of order) {
      if (signal.aborted || blockedAt !== null) break
      if (pool.stateOf(who.id).unusable === null) await tourAccount(who)
    }
    doubtsPages = false
    openLimit = autoOpenSteps + APP_MAX_AUTO_OPEN_STEPS
    tourSteps = steps.length - before.steps - (signInSteps - before.signIn) - (autoOpenSteps - before.autoOpen)
    // The AI's exploring starts here: the early-finish rule counts from the page the tour ended on.
    landing = view === null ? null : pathOf(view.url)
    signedIn = landing !== null
    doneSinceLanding = 0
    pathsSinceLanding = new Set()
  }

  if (input.tour === true && deps.autoOpenSettings === true) await runSettingsTour()
  if (blockedAt !== null) return outcome({ stoppedBy: blockedAt })
  if (item === null || plan === null) return outcome(signal.aborted && !isWalkOver ? { stop: 'timeout' } : {})

  if (plan.missingAccount !== null) {
    const detail = `This item ${plan.missingAccount}, and the project has none: the check goes on with the accounts it has.`
    await record({ action: SYSTEM_STEP, outcome: 'done', detail, refusalReason: null, view: null, screenshot: null, description: PLANNED_SEARCH })
    noteSteps = 1
  }

  while (stepsUsed() < maxSteps) {
    if (signal.aborted) return outcome({ stop: 'timeout' })
    if (meter.used() >= tokenCap) {
      // The sweep's own record uses no AI tokens: a sweep made before the cap (at the AI's finish) is still written down.
      await recordFullSweep()
      return outcome({ stop: 'tokens' })
    }
    if (deps.itemTokenLimit !== undefined && meter.used() >= deps.itemTokenLimit) break
    if (view === null) view = await readView()
    // Widened on purpose: the closures above change `account`, which TypeScript's narrowing here cannot see.
    const reading = account as AgentAccount | null
    if (view === null && reading !== null && unreadOf(reading.id) >= UNREADABLE_PAGES_BEFORE_STOP) {
      const who = reading
      const otherUsable = input.accounts.some((a) => a.id !== who.id && pool.stateOf(a.id).unusable === null)
      if (!otherUsable) {
        leaveAlone(who, PAGES_UNREADABLE_REASON)
        await record({ action: NO_ACTION, outcome: 'failed', detail: PAGE_UNREADABLE, refusalReason: null, view: null, screenshot: null, description: READ_PAGE })
        return outcome({ stop: 'error' })
      }
      // Another account still works: this one is set aside for the run, and the AI goes on with the others.
      pool.markUnusable(who.id, PAGES_UNREADABLE_REASON)
      const detail = `${unusableReason(who.label, PAGES_UNREADABLE_REASON)}.`
      await record({ action: NO_ACTION, outcome: 'failed', detail, refusalReason: null, view: null, screenshot: null, description: READ_PAGE })
      setUnread(who.id, 0)
      account = null
      view = null
    }
    if (view !== null) noteSettingsLinks(view)
    await passBlockAndArrive()
    if (signal.aborted) return outcome({ stop: 'timeout' })
    if (await stoppedByBlock()) return outcome({ stoppedBy: blockedAt })
    // What was seen before the last account was set aside is still judged; without any, there is nothing to judge.
    if (noAccountLeft()) return outcome(wasSignedIn ? {} : { stop: 'no_account' })

    let action: AppAction
    try {
      const decision = await deps.decideStep({ prompt: prompt(item, plan.places), apiKey: deps.apiKey, model: deps.model, signal, runId: input.run.id })
      meter.add(decision.tokensUsed)
      action = decision.action
      unreadableInARow = 0
    } catch (err) {
      meter.add(tokensOf(err))
      // The run's time ran out while the AI was being asked.
      if (signal.aborted) return outcome({ stop: 'timeout' })
      if (isGroqLimit(err)) return outcome({ stop: 'limit' })
      if (!(err instanceof StepDecisionError)) {
        console.error(`[appCheck] run ${input.run.id}, item ${item.id}: the AI failed, so the check ends`, safeMessage(err, deps.apiKey))
        return outcome({ stop: 'error' })
      }
      unreadableInARow += 1
      await record({ action: NO_ACTION, outcome: 'failed', detail: UNREADABLE, refusalReason: null, view: null, screenshot: null, description: ASKED })
      if (unreadableInARow >= APP_UNREADABLE_REPLIES_BEFORE_STOP) return outcome()
      continue
    }

    const refusal = action.type === 'finish' ? finishRefusal() : null
    if (action.type === 'finish' && refusal !== null) {
      // Recorded with no page, like an accepted finish, so the newest page of each account stays the one the AI acted on.
      await record({ action, outcome: 'refused', detail: '', refusalReason: refusal, view: null, screenshot: null })
      continue
    }
    if (action.type === 'finish' && deps.autoOpenSettings && account !== null && hasUntriedSettings() && autoOpenSteps < APP_MAX_AUTO_OPEN_STEPS) {
      // The finish is not recorded: the AI is asked again, with the opened pages among its steps.
      await openSettingsByItself()
      continue
    }
    if (action.type === 'finish') {
      await recordFullSweep()
      const known = steps.length
      const saved = await record({ action, outcome: 'done', detail: '', refusalReason: null, view: null, screenshot: null })
      const evidenceSteps = [...new Set(action.evidenceSteps)].filter((n) => n >= firstPosition && n < firstPosition + known)
      return outcome({ finished: isAiFinish(saved), evidenceSteps })
    }
    const signInStep = isSignInStep(action) && signInSteps < APP_MAX_SIGN_IN_STEPS
    if (action.type === 'search_help') {
      await searchHelpStep(action)
    } else if (action.type === 'switch_account') {
      await switchAccount(action)
      if (signInStep) signInSteps += 1
      await (isFirstUse() ? arrive() : signInByItself())
    } else {
      const before = { wasIn: isSignedInNow(), onForm: view?.hasPasswordField === true }
      await act(action)
      if (reportFiled) return outcome({ stop: 'report_filed' })
      if (signInStep) signInSteps += 1
      await signInAfter(before)
    }
    stalledInARow = steps.at(-1)?.outcome === 'refused' || steps.at(-1)?.outcome === 'failed' ? stalledInARow + 1 : 0
    if (stalledInARow >= APP_STALLED_STEPS_BEFORE_STOP) return outcome()
  }
  // Out of steps (or of this item's token share): the settings pages the AI never opened are opened all the same, as at a finish.
  if (deps.autoOpenSettings && account !== null && hasUntriedSettings()) await openSettingsByItself()
  // As in the loop: in the user's own Chrome, a block the sweep met may be cleared by hand before the check stops on it.
  await passBlock()
  if (signal.aborted) return outcome({ stop: 'timeout' })
  if (await stoppedByBlock()) return outcome({ stoppedBy: blockedAt })
  await recordFullSweep()
  return outcome()
}
