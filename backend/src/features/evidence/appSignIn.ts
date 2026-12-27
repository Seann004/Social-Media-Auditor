/**
 * A test account's saved sign-in: the app's cookies and what the app stored in the browser (local storage and browser
 * databases), sealed with the same key as the account's password, so the next run's fresh session for that account starts
 * signed in. Some apps ask a new device to prove who it is; with the sign-in kept, that is asked once per account instead of
 * every run. Accounts never share a sign-in: each one has its own.
 */
import type { BrowserContext } from 'playwright'
import { z } from 'zod'
import { isInAppScope } from './appGuard.js'
import type { AppSource } from './appTypes.js'
import { withinTimeout } from './browser.js'
import { logCaptureFailure } from './captureLog.js'
import { SIGN_IN_DATABASES_MS, SIGN_IN_MAX_BYTES } from './config.js'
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
  /** A cookie kept apart per top-level site. Without its partition it would go back as another cookie. */
  partitionKey?: string
  _crHasCrossSiteAncestor?: boolean
}

/** What one address stored in the browser besides cookies. */
export interface SavedOrigin {
  origin: string
  localStorage: { name: string; value: string }[]
  /** Browser databases, as the browser gave them. */
  indexedDB?: unknown[]
}

export interface SavedSignIn {
  cookies: SavedCookie[]
  origins: SavedOrigin[]
}

/** Where sealed sign-ins are kept: one per test account, null when there is none. */
export interface SignInRepo {
  getSavedSignIn(accountId: string): Promise<string | null>
  setSavedSignIn(accountId: string, blob: string | null): Promise<void>
}

export interface SavedSignInStore {
  /** The account's saved sign-in, or null when there is none or it can't be opened. Rejects when it couldn't be read, which doesn't mean that there is none. */
  load(accountId: string): Promise<SavedSignIn | null>
  /** Keeps the app's part of this sign-in (nothing left clears it). False when it could not be stored. Never throws. */
  save(accountId: string, signIn: SavedSignIn): Promise<boolean>
  /**
   * Whether somebody else stored another sign-in for the account since this store last loaded or saved it, as a person does who
   * connects it again. Null when that can't be said: it did neither, or the stored one can't be read. Never throws.
   */
  replacedSince?(accountId: string): Promise<boolean | null>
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
  partitionKey: z.string().optional(),
  _crHasCrossSiteAncestor: z.boolean().optional(),
})
const cookiesSchema = z.array(cookieSchema)
const signInSchema = z.object({
  cookies: cookiesSchema,
  origins: z.array(
    z.object({
      origin: z.string(),
      localStorage: z.array(z.object({ name: z.string(), value: z.string() })),
      indexedDB: z.array(z.unknown()).optional(),
    }),
  ),
})
const SEALED_VERSION = 2
/** What a blob holds. One sealed before the app's storage was kept too is a plain list of cookies. */
const sealedSchema = z.union([
  cookiesSchema.transform((cookies): SavedSignIn => ({ cookies, origins: [] })),
  signInSchema.extend({ v: z.literal(SEALED_VERSION) }).transform(({ cookies, origins }): SavedSignIn => ({ cookies, origins })),
])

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

/** The app's part of a sign-in: its cookies, and what the app's own addresses and its sign-in domains stored. */
export function inAppScope(signIn: SavedSignIn, appUrl: string, loginDomains: string[]): SavedSignIn {
  return {
    cookies: appCookies(signIn.cookies, appUrl, loginDomains),
    origins: signIn.origins.filter((stored) => isInAppScope(stored.origin, appUrl, loginDomains)),
  }
}

function withoutDatabases(signIn: SavedSignIn): SavedSignIn {
  return { cookies: signIn.cookies, origins: signIn.origins.map(({ origin, localStorage }) => ({ origin, localStorage })) }
}

/** The sealed sign-in, of at most SIGN_IN_MAX_BYTES: too big, it leaves out the browser databases, then local storage. */
export function sealSignIn(signIn: SavedSignIn, key: Buffer, projectId: string, accountId: string): string {
  const seal = ({ cookies, origins }: SavedSignIn): string =>
    encryptSecret(JSON.stringify({ v: SEALED_VERSION, cookies, origins }), key, signInAad(projectId, accountId))
  const whole = seal(signIn)
  if (whole.length <= SIGN_IN_MAX_BYTES) return whole
  const smaller = seal(withoutDatabases(signIn))
  return smaller.length <= SIGN_IN_MAX_BYTES ? smaller : seal({ cookies: signIn.cookies, origins: [] })
}

/** The sealed sign-in, or null for another key, project or account, a password, or damaged data. */
export function openSignIn(blob: string, key: Buffer, projectId: string, accountId: string): SavedSignIn | null {
  try {
    const parsed = sealedSchema.safeParse(JSON.parse(decryptSecret(blob, key, signInAad(projectId, accountId))))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** The whole sign-in of a browser context. Browser databases that can't be read, or not in time, are left out. */
export async function takeSignIn(context: BrowserContext, databasesMs = SIGN_IN_DATABASES_MS): Promise<SavedSignIn> {
  const whole = withinTimeout(context.storageState({ indexedDB: true }), databasesMs, 'Reading the browser databases')
  return signInSchema.parse(await whole.catch(() => context.storageState()))
}

/** Puts a saved sign-in into a fresh context, before its first page. Browser databases that can't be put back are left out. */
export async function putSignIn(context: BrowserContext, signIn: SavedSignIn): Promise<void> {
  await context.setStorageState(signIn).catch(() => context.setStorageState(withoutDatabases(signIn)))
}

/** Only the kind of error reaches the log: its message could hold a cookie or a stored value. */
function logFailure(what: string, appUrl: string, err: unknown): void {
  logCaptureFailure(what, appUrl, err instanceof Error ? err.name : 'error')
}

export function createSignInStore(opts: { repo: SignInRepo; key: Buffer; projectId: string; app: AppSource }): SavedSignInStore {
  const { repo, key, projectId, app } = opts
  /** Each account's sealed sign-in as this store last read or wrote it: no two are sealed alike. Replaced, never changed in place. */
  let known: ReadonlyMap<string, string | null> = new Map()
  const remember = (accountId: string, blob: string | null): void => {
    known = new Map(known).set(accountId, blob)
  }
  return {
    async load(accountId) {
      try {
        const blob = await repo.getSavedSignIn(accountId)
        remember(accountId, blob)
        return blob === null ? null : openSignIn(blob, key, projectId, accountId)
      } catch (err) {
        logFailure('Could not load a saved sign-in', app.appUrl, err)
        throw new Error('The saved sign-in could not be read.')
      }
    },
    async save(accountId, signIn) {
      try {
        const kept = inAppScope(signIn, app.appUrl, app.loginDomains)
        const empty = kept.cookies.length === 0 && kept.origins.length === 0
        const blob = empty ? null : sealSignIn(kept, key, projectId, accountId)
        await repo.setSavedSignIn(accountId, blob)
        remember(accountId, blob)
        return true
      } catch (err) {
        logFailure('Could not save a sign-in', app.appUrl, err)
        return false
      }
    },
    async replacedSince(accountId) {
      const mine = known.get(accountId)
      if (mine === undefined) return null
      try {
        return (await repo.getSavedSignIn(accountId)) !== mine
      } catch (err) {
        logFailure('Could not look at a saved sign-in', app.appUrl, err)
        return null
      }
    },
  }
}
