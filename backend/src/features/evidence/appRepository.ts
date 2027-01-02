import type {
  AppChange,
  AppSource,
  AppStep,
  NewAppChange,
  NewAppStep,
  NewTestAccount,
  TestAccount,
  TestAccountPatch,
} from './appTypes.js'

/** A test account's label is already used in its project: the unique (projectId, label) of migration 002. */
export class TestAccountLabelTakenError extends Error {
  constructor(op: string) {
    super(`${op}: the project already has an account with this label`)
    this.name = 'TestAccountLabelTakenError'
  }
}

export interface AppSourceInput {
  appUrl: string
  loginDomains: string[]
}

export interface AppChangePatch {
  restored?: boolean
  restoreDetail?: string | null
  saveControl?: string | null
}

export interface AppRepository {
  getAppSource(projectId: string): Promise<AppSource | null>
  /** One row per project: saving again replaces it. An address of its own ends a link to another project's accounts. */
  saveAppSource(projectId: string, input: AppSourceInput, userId: string | null): Promise<AppSource>
  /** Links the project to the one holding its test accounts, with that project's address. */
  linkAppSource(projectId: string, holder: AppSource, userId: string | null): Promise<AppSource>
  /** The projects linked to this one. */
  listSharingProjects(holderProjectId: string): Promise<string[]>

  /** In label order. */
  listTestAccounts(projectId: string): Promise<TestAccount[]>
  /** Every account of these projects, in label order. */
  listAccountsOfProjects(projectIds: readonly string[]): Promise<TestAccount[]>
  getTestAccount(id: string): Promise<TestAccount | null>
  /** Throws TestAccountLabelTakenError when the project already has an account with the label. */
  addTestAccount(input: NewTestAccount): Promise<TestAccount>
  /** Throws TestAccountLabelTakenError when the new label is taken. */
  updateTestAccount(id: string, patch: TestAccountPatch): Promise<TestAccount>
  deleteTestAccount(id: string): Promise<void>
  /** Writes down that the password is about to be typed. False when `before` is no longer the stored time: another server
   *  did so meanwhile, and only that one may type. */
  claimPasswordTry(accountId: string, before: string | null, at: string): Promise<boolean>
  /** The account's sealed sign-in (see appSignIn.ts), or null. Kept apart from TestAccount so no view can show it. */
  getSavedSignIn(accountId: string): Promise<string | null>
  /** Stores or (null) clears the account's sealed sign-in. */
  setSavedSignIn(accountId: string, blob: string | null): Promise<void>

  addStep(input: NewAppStep): Promise<AppStep>
  /** One run's steps in position order, for one item or (without `itemId`) for all. */
  listSteps(runId: string, itemId?: string): Promise<AppStep[]>

  /** Which of these pages a step in the app points to: those are the app's own screens. The others are help and policy pages. */
  screenPageIds(pageIds: readonly string[]): Promise<string[]>

  addChange(input: NewAppChange): Promise<AppChange>
  updateChange(id: string, patch: AppChangePatch): Promise<AppChange>
  listChanges(runId: string, opts?: { itemId?: string; unrestoredOnly?: boolean }): Promise<AppChange[]>
  /** What any run changed on these accounts and couldn't put back, oldest first. */
  listLeftChanged(accountIds: readonly string[]): Promise<AppChange[]>
  /** Whether SafetyAudit ever recorded a change on this account, in any run, put back or not. */
  hasChangesForAccount(accountId: string): Promise<boolean>
}
