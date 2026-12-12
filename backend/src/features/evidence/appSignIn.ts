/**
 * A test account's saved sign-in: the app's cookies at the end of a run, sealed with the same key as the account's
 * password, so the next run's fresh session for that account starts signed in. An app such as TikTok asks a new
 * device to prove who it is; with the sign-in kept, that is asked once per account instead of every run. Accounts
 * never share cookies: each one has its own. Saving and loading never stop a run.
 */
import { z } from 'zod'
import { isInAppScope } from './appGuard.js'
import type { AppSource } from './appTypes.js'
import { logCaptureFailure } from './captureLog.js'
import { decryptSecret, encryptSecret, secretAad } from './secrets.js'

export interface SavedCookie {
  name: string
  value: string
  domain: string
  path: string
  expires: number
  httpOnly: boolean
  secure: boolean
  sameSite: 'Strict' | 'Lax' | 'None'
}

/** Where sealed sign-ins are kept: one per test account, null when there is none. */
export interface SignInRepo {
  getSavedSignIn(accountId: string): Promise<string | null>
  setSavedSignIn(accountId: string, blob: string | null): Promise<void>
}

export interface SavedSignInStore {
  /** The account's saved app cookies, or null when there are none or they cannot be read. Never throws. */
  load(accountId: string): Promise<SavedCookie[] | null>
  /** Keeps the app's cookies among these (none left clears it). Never throws. */
  save(accountId: string, cookies: readonly SavedCookie[]): Promise<void>
}

const cookieSchema = z.object({
  name: z.string(),
  value: z.string(),
  domain: z.string(),
  path: z.string(),
  expires: z.number(),
  httpOnly: z.boolean(),
  secure: z.boolean(),
  sameSite: z.enum(['Strict', 'Lax', 'None']),
})
const cookiesSchema = z.array(cookieSchema)

/** A label of its own, so a sealed password never opens as a sign-in, nor a sign-in as a password. */
function signInAad(projectId: string, accountId: string): string {
  return `${secretAad(projectId, accountId)}#sign-in`
}

/** The cookies of the app's own addresses and its sign-in domains; any other site's are dropped. */
export function appCookies(cookies: readonly SavedCookie[], appUrl: string, loginDomains: string[]): SavedCookie[] {
  // A cookie names a host but no scheme or port, so it is checked as the app's own scheme and port, and as plain https.
  const app = new URL(appUrl)
  const appPort = app.port ? `:${app.port}` : ''
  return cookies.filter((cookie) => {
    const host = cookie.domain.replace(/^\./, '')
    if (host === '') return false
    return isInAppScope(`${app.protocol}//${host}${appPort}/`, appUrl, loginDomains) || isInAppScope(`https://${host}/`, appUrl, loginDomains)
  })
}

export function sealSignIn(cookies: readonly SavedCookie[], key: Buffer, projectId: string, accountId: string): string {
  return encryptSecret(JSON.stringify(cookies), key, signInAad(projectId, accountId))
}

/** The sealed cookies, or null for another key, project or account, a password, or damaged data. */
export function openSignIn(blob: string, key: Buffer, projectId: string, accountId: string): SavedCookie[] | null {
  try {
    const parsed = cookiesSchema.safeParse(JSON.parse(decryptSecret(blob, key, signInAad(projectId, accountId))))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Only the kind of error reaches the log: its message could hold a cookie. */
function logFailure(what: string, appUrl: string, err: unknown): void {
  logCaptureFailure(what, appUrl, err instanceof Error ? err.name : 'error')
}

export function createSignInStore(opts: { repo: SignInRepo; key: Buffer; projectId: string; app: AppSource }): SavedSignInStore {
  const { repo, key, projectId, app } = opts
  return {
    async load(accountId) {
      try {
        const blob = await repo.getSavedSignIn(accountId)
        return blob === null ? null : openSignIn(blob, key, projectId, accountId)
      } catch (err) {
        logFailure('Could not load a saved sign-in', app.appUrl, err)
        return null
      }
    },
    async save(accountId, cookies) {
      try {
        const kept = appCookies(cookies, app.appUrl, app.loginDomains)
        await repo.setSavedSignIn(accountId, kept.length === 0 ? null : sealSignIn(kept, key, projectId, accountId))
      } catch (err) {
        logFailure('Could not save a sign-in', app.appUrl, err)
      }
    },
  }
}
