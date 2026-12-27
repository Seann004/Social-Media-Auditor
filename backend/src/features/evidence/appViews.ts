/** What the browser is shown of app evidence. A test account's view never carries its password or ciphertext. */
import type { SavedScreens } from './appLibrary.js'
import { isLookFurtherHint, LOOK_FURTHER } from './appSteps.js'
import type { AccountConnection, AgeGroup, AppChange, AppSource, AppStep, AppStepOutcome, TestAccount } from './appTypes.js'
import type { EvidenceRun, PageSummary } from './types.js'

export interface TestAccountView {
  id: string
  label: string
  ageGroup: AgeGroup
  age: number | null
  /** Null for an account of another project: whoever only uses it doesn't see its login name. */
  loginName: string | null
  handles: string[]
  untouched: boolean
  /** Always true: an account cannot be saved without one. The password itself is write-only. */
  hasPassword: true
  connection: AccountConnection
  /** Why the account needs a person, or that a person confirmed its sign-in. */
  connectionNote: string | null
  /** When the account was last seen signed in. */
  connectionCheckedAt: string | null
  updatedAt: string
}

/** The project holding the test accounts in use. Both null for someone who can't open that project. */
export interface SharedFromView {
  projectId: string | null
  title: string | null
}

export interface AppSourceView {
  appUrl: string
  loginDomains: string[]
  updatedAt: string
}

export interface SavedScreensView {
  /** How many there are, and when those of the oldest account were saved. Null when there are none. */
  screens: { count: number; savedAt: string } | null
  /** Whether they are being saved now. */
  saving: boolean
  /** Why the last saving left something out, as a sentence. */
  savingProblem: string | null
}

export interface AppStepView {
  id: string
  position: number
  accountLabel: string | null
  line: string
  outcome: AppStepOutcome
  refusalReason: string | null
  pageId: string | null
  hasScreenshot: boolean
  /**
   * The early-finish nudge: stored as a refusal (so it is never evidence) but shown as a hint to look
   * further, not as a safety refusal.
   */
  hint: boolean
}

export interface AppChangeView {
  id: string
  itemId: string | null
  accountLabel: string
  pageUrl: string
  control: string
  before: string
  after: string
  restored: boolean
  restoreDetail: string | null
}

export function toTestAccountView(account: TestAccount): TestAccountView {
  return {
    id: account.id,
    label: account.label,
    ageGroup: account.ageGroup,
    age: account.age,
    loginName: account.loginName,
    handles: [...account.handles],
    untouched: account.untouched,
    hasPassword: true,
    connection: account.connection,
    connectionNote: account.connectionNote,
    connectionCheckedAt: account.connectionCheckedAt,
    updatedAt: account.updatedAt,
  }
}

export function toSharedAccountView(account: TestAccount): TestAccountView {
  return { ...toTestAccountView(account), loginName: null }
}

export function toAppSourceView(source: AppSource): AppSourceView {
  return { appUrl: source.appUrl, loginDomains: [...source.loginDomains], updatedAt: source.updatedAt }
}

/** `saving`: the run that saves screens now. `newest`: the last one there was, going on or not. One that goes on has no error yet. */
export function toSavedScreensView({ pageCount, oldest }: Pick<SavedScreens, 'pageCount' | 'oldest'>, saving: EvidenceRun | null, newest: EvidenceRun | undefined): SavedScreensView {
  return {
    screens: oldest === null ? null : { count: pageCount, savedAt: oldest },
    saving: saving !== null,
    savingProblem: newest?.error ?? null,
  }
}

/** The marker of a refused step in its line, after the step number and account. */
const REFUSED_MARK = ' · Refused: '

/** Rows stored before the nudge had its own words say "Refused:"; they are shown with the hint's words. */
function hintLine(line: string): string {
  const at = line.indexOf(REFUSED_MARK)
  return at === -1 ? line : `${line.slice(0, at)} · ${LOOK_FURTHER}: ${line.slice(at + REFUSED_MARK.length)}`
}

/** `pages` holds the step pages by id; a step whose page has a picture can show it. */
export function toAppStepView(step: AppStep, pages: ReadonlyMap<string, PageSummary>): AppStepView {
  const page = step.pageId ? pages.get(step.pageId) : undefined
  const hint = step.outcome === 'refused' && isLookFurtherHint(step.refusalReason)
  return {
    id: step.id,
    position: step.position,
    accountLabel: step.accountLabel,
    line: hint ? hintLine(step.line) : step.line,
    outcome: step.outcome,
    refusalReason: step.refusalReason,
    pageId: step.pageId,
    hasScreenshot: page !== undefined && page.screenshotPath !== null,
    hint,
  }
}

export function toAppChangeView(change: AppChange): AppChangeView {
  return {
    id: change.id,
    itemId: change.itemId,
    accountLabel: change.accountLabel,
    pageUrl: change.pageUrl,
    control: change.control,
    before: change.before,
    after: change.after,
    restored: change.restored,
    restoreDetail: change.restoreDetail,
  }
}
