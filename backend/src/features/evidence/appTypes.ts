/** Types for app evidence: the AI uses the platform's web app with test accounts. */

import type { LoginKind } from './loginKind.js'

export type AgeGroup = 'under_18' | 'adult'
export type RunSource = 'pages' | 'app' | 'repo'

export interface AppSource {
  id: string
  projectId: string
  appUrl: string
  loginDomains: string[]
  /** The project whose test accounts this one uses, or null when it has its own. */
  sharedFromProjectId: string | null
  updatedBy: string | null
  updatedAt: string
}

/** Is a test account signed in? `not_connected` until a person signs it in on the website; `needs_reconnect` when the app
 *  signed it out and SafetyAudit can't sign it in again by itself. */
export type AccountConnection = 'not_connected' | 'connected' | 'needs_reconnect'

/** What is known about an account's sign-in. A new account starts not connected, with the rest null. */
export interface AccountConnectionState {
  connection: AccountConnection
  /** Why it isn't connected, or what a person should know about it. */
  connectionNote: string | null
  /** The last time it was seen signed in. */
  connectionCheckedAt: string | null
  /** The last time SafetyAudit typed its password: at most once a day. */
  passwordTriedAt: string | null
}

export interface TestAccount extends AccountConnectionState {
  id: string
  projectId: string
  label: string
  ageGroup: AgeGroup
  age: number | null
  loginName: string
  handles: string[]
  passwordCiphertext: string
  /** Marked by an auditor: SafetyAudit never changes this account, so what it shows is the app's default. */
  untouched: boolean
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

/** The caller supplies `id`, because the encryption's AAD needs it. */
export type NewTestAccount = Omit<TestAccount, keyof AccountConnectionState | 'createdAt' | 'updatedAt'>

export type TestAccountPatch = Partial<
  Pick<TestAccount, 'label' | 'ageGroup' | 'age' | 'loginName' | 'handles' | 'passwordCiphertext' | 'untouched' | keyof AccountConnectionState>
>

/** What the AI may know about an account. Deliberately no login name and no password: only the kind of login. */
export interface AgentAccount {
  id: string
  label: string
  ageGroup: AgeGroup
  age: number | null
  handles: string[]
  loginKind: LoginKind
  /** Nothing on this account may be changed: its settings show the app's defaults. */
  untouched: boolean
}

export interface AppElementState {
  checked?: boolean
  selected?: boolean
  disabled?: boolean
  expanded?: boolean
  /** The control opens a pop-up (aria-haspopup "dialog" or "true"). */
  opensPopup?: boolean
  value?: string
  options?: string[]
}

export interface AppElement {
  ref: string
  role: string
  name: string
  tag: string
  inputType: string | null
  href: string | null
  /** g1, g2, ...: the nearest enclosing form, dialog or composer; null when none. */
  groupId: string | null
  /** l1, l2, ...: the nearest enclosing listbox or menu, for its options; absent or null when none. */
  listId?: string | null
  state: AppElementState
  contextText: string
  /** The name of the fieldset or group the control is one of, such as "Who can tag you"; empty or missing when it has none. */
  groupLabel?: string
}

/** Every URL here (`url`, `href`, `frameUrls`) is already redacted; the real addresses stay in the isolated world. */
export interface AppView {
  url: string
  title: string
  text: string
  elements: AppElement[]
  frameUrls: string[]
  hasPasswordField: boolean
}

/** `account` and `target` are account labels. */
export type AppAction =
  | { type: 'open_link'; ref?: string; url?: string }
  | { type: 'click'; ref: string; target?: string }
  | { type: 'type'; ref: string; text: string }
  | { type: 'fill_credential'; ref: string; account: string; field: 'login' | 'password' }
  | { type: 'select'; ref: string; option: string }
  | { type: 'toggle'; ref: string; target?: string }
  | { type: 'back' }
  | { type: 'switch_account'; account: string }
  /** A help-centre search by SafetyAudit's own signed-out reader (appHelpSearch.ts): nothing is typed into the app. */
  | { type: 'search_help'; text: string }
  | { type: 'finish'; observations: string; evidenceSteps: number[] }

export type AppStepOutcome = 'done' | 'refused' | 'failed' | 'blocked'

export interface AppStep {
  id: string
  runId: string
  /** Null: a step of a settings walk that belongs to no checklist item. */
  itemId: string | null
  /** Starts at 1 in each check, or where a walk is told to go on; the same number as `Step <n>` in the line, the replay and `evidenceSteps`. */
  position: number
  accountId: string | null
  accountLabel: string | null
  action: AppAction
  line: string
  outcome: AppStepOutcome
  refusalReason: string | null
  pageId: string | null
  createdAt: string
}

export type NewAppStep = Omit<AppStep, 'id' | 'createdAt'>

export interface AppChange {
  id: string
  runId: string
  itemId: string | null
  accountId: string | null
  accountLabel: string
  pageUrl: string
  role: string
  control: string
  before: string
  after: string
  saveControl: string | null
  restored: boolean
  restoreDetail: string | null
  createdAt: string
}

/** A new change starts unrestored. */
export type NewAppChange = Omit<AppChange, 'id' | 'createdAt' | 'restored' | 'restoreDetail'>

export interface StoppedBy {
  url: string
  detail: string
}
