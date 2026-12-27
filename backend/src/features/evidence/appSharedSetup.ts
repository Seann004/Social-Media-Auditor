/**
 * Which test accounts a project uses: its own, or those of another project of the same head auditor on the same platform,
 * so that an account is connected once and not once for every audit. Nothing is copied: the accounts, their passwords and
 * their sign-ins stay with the project holding them.
 */
import { ALL_NEED_RECONNECTING, ALL_NEED_RECONNECTING_ELSEWHERE } from './appConnection.js'
import type { AppRepository } from './appRepository.js'
import type { AppSource, TestAccount } from './appTypes.js'
import type { AuditData, ProjectInfo } from './auditData.js'
import type { RunStartDeps } from './runStart.js'

export interface ProjectSetup {
  /** The app's address and log-in domains. `source.projectId` is the project holding the accounts. */
  source: AppSource
  /** Never empty. */
  accounts: TestAccount[]
  /** Another project holds them. */
  shared: boolean
}

export interface SharedSetupDeps {
  appRepo: AppRepository
  audit: Pick<AuditData, 'getProjectInfo' | 'listSiblingProjects'>
}

/** The other projects of this one's head auditor on its platform. None when it has no head auditor, or is gone. */
async function siblingsOf({ audit }: SharedSetupDeps, projectId: string): Promise<string[]> {
  const project = await audit.getProjectInfo(projectId)
  if (project === null || project.headAuditorId === null) return []
  const all = await audit.listSiblingProjects(project.headAuditorId, project.platform)
  return all.map((p) => p.projectId).filter((id) => id !== projectId)
}

/** What the project holds, as another one uses it. Null when it has no accounts left. */
async function heldBy({ appRepo }: SharedSetupDeps, holderId: string): Promise<ProjectSetup | null> {
  const [source, accounts] = await Promise.all([appRepo.getAppSource(holderId), appRepo.listTestAccounts(holderId)])
  return source === null || accounts.length === 0 ? null : { source, accounts, shared: true }
}

/** The other project whose connected account was seen signed in last, which this one is offered. Looks only: nothing is linked. */
export async function connectedSetupFor(deps: SharedSetupDeps, projectId: string): Promise<string | null> {
  return lastConnectedAmong(deps, await siblingsOf(deps, projectId))
}

/** The same for a project that doesn't exist yet: which of this head auditor's projects would lend it its accounts. */
export async function connectedProjectOf(deps: SharedSetupDeps, headAuditorId: string, platform: string): Promise<ProjectInfo | null> {
  const projects = await deps.audit.listSiblingProjects(headAuditorId, platform)
  const holderId = await lastConnectedAmong(deps, projects.map((p) => p.projectId))
  if (holderId === null || (await heldBy(deps, holderId)) === null) return null
  return projects.find((p) => p.projectId === holderId) ?? null
}

/** The one of these projects whose connected account was seen signed in last. */
async function lastConnectedAmong({ appRepo }: Pick<SharedSetupDeps, 'appRepo'>, projectIds: string[]): Promise<string | null> {
  if (projectIds.length === 0) return null
  const seenAt = (a: TestAccount): number => Date.parse(a.connectionCheckedAt ?? '') || 0
  const connected = (await appRepo.listAccountsOfProjects(projectIds)).filter((a) => a.connection === 'connected')
  return connected.reduce<TestAccount | null>((last, a) => (last !== null && seenAt(last) >= seenAt(a) ? last : a), null)?.projectId ?? null
}

/**
 * The app address and test accounts the project uses: its own; else those of the project it is linked to, while both still
 * have the same head auditor and platform; else those of the one connected last. Null when there are none.
 */
export async function setupProjectOf(deps: SharedSetupDeps, projectId: string): Promise<ProjectSetup | null> {
  const { appRepo } = deps
  const [source, accounts] = await Promise.all([appRepo.getAppSource(projectId), appRepo.listTestAccounts(projectId)])
  if (accounts.length > 0) return source === null ? null : { source, accounts, shared: false }
  const linkedTo = source?.sharedFromProjectId ?? null
  const linked = linkedTo !== null && (await siblingsOf(deps, projectId)).includes(linkedTo) ? await heldBy(deps, linkedTo) : null
  if (linked !== null) return linked
  const connected = await connectedSetupFor(deps, projectId)
  return connected === null ? null : heldBy(deps, connected)
}

/** Links the project to the one holding the accounts it uses, so that it keeps them. Nothing for its own. */
export async function rememberSharedSetup({ appRepo }: Pick<SharedSetupDeps, 'appRepo'>, projectId: string, setup: ProjectSetup, userId: string): Promise<void> {
  if (!setup.shared) return
  const source = await appRepo.getAppSource(projectId)
  if (source?.sharedFromProjectId === setup.source.projectId) return
  await appRepo.linkAppSource(projectId, setup.source, userId)
}

/**
 * Before a project gets its first own account: the app address that was only lent to it becomes its own, so that nobody has
 * to type it again. That ends the sharing. An address of its own stays.
 */
export async function takeOverAddress(deps: SharedSetupDeps, projectId: string, userId: string): Promise<void> {
  const current = await deps.appRepo.getAppSource(projectId)
  if (current !== null && current.sharedFromProjectId === null) return
  const lent = (await setupProjectOf(deps, projectId))?.source ?? current
  if (lent !== null) await deps.appRepo.saveAppSource(projectId, { appUrl: lent.appUrl, loginDomains: lent.loginDomains }, userId)
}

export interface LockedSetup {
  /** Null when the project has no accounts to use. */
  setup: ProjectSetup | null
  release(): void
}

/**
 * Locks the project and, when its accounts are another project's, that one too: no sign-in window opens there, and no
 * account is removed, while something starts here. Null when either is held.
 */
export async function lockSetup(deps: SharedSetupDeps & Pick<RunStartDeps, 'acquire'>, projectId: string): Promise<LockedSetup | null> {
  const release = deps.acquire(projectId)
  if (release === null) return null
  let locked: LockedSetup | null = null
  try {
    const setup = await setupProjectOf(deps, projectId)
    const releaseHolder = setup?.shared ? deps.acquire(setup.source.projectId) : (): void => undefined
    if (releaseHolder !== null) {
      locked = {
        setup,
        release: () => {
          releaseHolder()
          release()
        },
      }
    }
    return locked
  } finally {
    if (locked === null) release()
  }
}

/** Why no check can start with these accounts, as a sentence, or null while one of them can be used. */
export function whyNobodyCanBeUsed({ accounts, shared }: ProjectSetup): string | null {
  if (accounts.some((a) => a.connection !== 'needs_reconnect')) return null
  return shared ? ALL_NEED_RECONNECTING_ELSEWHERE : ALL_NEED_RECONNECTING
}
