// A stand-in for a project's app set-up: the address, the test accounts, their connections and the sign-in window.
// Shapes follow src/features/evidence/types.ts; the sentences are the server's own.
import type { Route } from '@playwright/test'

type Json = Record<string, unknown>

/** A test account as the page posts it. */
export interface SavedAccount {
  label: string
  ageGroup: string
  loginName: string
  password?: string
}

export interface StubAccount {
  id: string
  label: string
  ageGroup: 'under_18' | 'adult'
  age: number | null
  /** Null on another project's account: only that project is told. */
  loginName: string | null
  connection: 'not_connected' | 'connected' | 'needs_reconnect'
  connectionNote?: string | null
  connectionCheckedAt?: string | null
  /** Its app shows visitors no log-in, so Done can't tell. */
  cannotTell?: boolean
}

/** What a project starts with. Left out: no address and no accounts. */
export interface AppSetupSeed {
  accounts: StubAccount[]
  sharedFrom?: { projectId: string | null; title: string | null }
  /** What is saved of the app's screens. Left out: 84 of them, on 26 December. */
  screens?: { screens: Json | null; saving: boolean; savingProblem: string | null }
}

export const APP_URL = 'https://social.example.test'
const CHECKED_AT = '2026-12-26T09:10:00.000Z'
const PAGE = { width: 1280, height: 900 }
const NOBODY_YET = 'Nobody is signed in yet. Sign in on the picture, then press Done.'
export const CANNOT_TELL = "This app shows visitors no log-in, so SafetyAudit can't tell."
const KEPT_BY_HAND = "Confirmed by a person. SafetyAudit couldn't check it itself."

/** The app's page as the sign-in window shows it: a log-in form, or the start page once a click signed the account in. */
const picture = (signedIn: boolean): string => {
  const box = (y: number, fill: string, text: string, ink: string): string =>
    `<rect x="440" y="${y}" width="400" height="64" rx="10" fill="${fill}" stroke="#cbd5e1"/><text x="464" y="${y + 41}" font-size="26" fill="${ink}">${text}</text>`
  const form = box(330, '#fff', 'Email', '#94a3b8') + box(414, '#fff', 'Password', '#94a3b8') + box(498, '#2563eb', 'Log in', '#fff')
  const home = box(330, '#fff', 'Home', '#0f172a') + box(414, '#fff', 'Friends', '#0f172a') + box(498, '#fff', 'Settings', '#0f172a')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE.width}" height="${PAGE.height}" font-family="sans-serif">
<rect width="100%" height="100%" fill="#f1f5f9"/><text x="440" y="270" font-size="44" font-weight="700" fill="#0f172a">${signedIn ? 'Welcome back' : 'Log in to Social'}</text>${signedIn ? home : form}</svg>`
}

const json = (route: Route, body: unknown, status = 200): Promise<void> =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

const viewOf = ({ cannotTell: _cannotTell, ...account }: StubAccount): Json => ({
  handles: [],
  untouched: false,
  hasPassword: account.loginName !== null,
  connectionNote: null,
  connectionCheckedAt: account.connection === 'not_connected' ? null : CHECKED_AT,
  updatedAt: '2026-11-04T08:31:00.000Z',
  ...account,
})

export interface AppSetupStub {
  /** Answers a request about the set-up, or null when it is about something else. */
  handle(route: Route, method: string, path: string): Promise<void> | null
}

/**
 * State lives in the closure, so a sign-in changes what the next GET returns. `onAccount`: told about each account posted.
 * `onClick`: told where the sign-in window's page was clicked, in the page's own pixels.
 */
export function createAppSetupStub(
  seed: AppSetupSeed | undefined,
  onAccount: (body: SavedAccount) => void,
  onClick: (at: { x: number; y: number }) => void,
): AppSetupStub {
  let app: Json | null = seed ? { appUrl: APP_URL, loginDomains: [], updatedAt: '2026-11-04T08:30:00.000Z' } : null
  let accounts: StubAccount[] = seed?.accounts ?? []
  let open: { id: string; accountId: string; signedIn: boolean } | null = null
  let windows = 0

  const change = (id: string, patch: Partial<StubAccount>): void => {
    accounts = accounts.map((a) => (a.id === id ? { ...a, ...patch } : a))
  }
  const connect = (id: string, note: string | null): void =>
    change(id, { connection: 'connected', connectionNote: note, connectionCheckedAt: CHECKED_AT })

  function add(route: Route): Promise<void> {
    const body = route.request().postDataJSON() as SavedAccount & { ageGroup: StubAccount['ageGroup']; age: number | null }
    onAccount(body)
    // A password is write-only: the view says only that one is saved.
    const { password: _password, ...rest } = body
    const account: StubAccount = { ...rest, id: `acct-${accounts.length + 1}`, connection: 'not_connected' }
    accounts = [...accounts, account]
    return json(route, { account: viewOf(account) }, 201)
  }

  function done(route: Route, window: { accountId: string; signedIn: boolean }): Promise<void> {
    const { keep = false } = route.request().postDataJSON() as { keep?: boolean }
    const account = accounts.find((a) => a.id === window.accountId)
    if (!window.signedIn) return json(route, { connected: false, canKeep: false, note: NOBODY_YET })
    if (account?.cannotTell && !keep) return json(route, { connected: false, canKeep: true, note: CANNOT_TELL })
    const note = keep ? KEPT_BY_HAND : null
    connect(window.accountId, note)
    open = null
    return json(route, { connected: true, canKeep: false, note })
  }

  /** The sign-in window's own routes: its picture, the inputs, Done and Cancel. Any click signs the account in. */
  function inWindow(route: Route, method: string, windowId: string, action: string | undefined): Promise<void> {
    if (open === null || open.id !== windowId) return json(route, { error: 'This sign-in window has closed. Open a new one.' }, 404)
    if (action === 'picture') {
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        headers: { 'X-Page-Width': String(PAGE.width), 'X-Page-Height': String(PAGE.height), 'Access-Control-Expose-Headers': 'X-Page-Width, X-Page-Height' },
        body: picture(open.signedIn),
      })
    }
    if (action === 'done') return done(route, open)
    if (action === 'click') {
      onClick(route.request().postDataJSON() as { x: number; y: number })
      open = { ...open, signedIn: true }
    }
    if (method === 'DELETE') open = null
    return route.fulfill({ status: 204 })
  }

  function onOneAccount(route: Route, id: string, action: string): Promise<void> {
    const account = accounts.find((a) => a.id === id)
    if (!account) return json(route, { error: 'That was not found.' }, 404)
    if (action === 'sign-in') {
      windows += 1
      open = { id: `w-${windows}`, accountId: id, signedIn: false }
      return json(route, { windowId: open.id }, 201)
    }
    connect(id, null)
    return json(route, { account: viewOf({ ...account, connectionCheckedAt: CHECKED_AT }), note: null })
  }

  return {
    handle(route, method, path) {
      if (path.endsWith('/app-setup')) {
        return json(route, { app, accounts: accounts.map(viewOf), sharedFrom: seed?.sharedFrom ?? null, secretKeyConfigured: true, ...(seed?.screens ?? { screens: seed ? { count: 84, savedAt: CHECKED_AT } : null, saving: false, savingProblem: null }) })
      }
      if (path.endsWith('/app-source') && method === 'PUT') {
        app = { ...(route.request().postDataJSON() as Json), updatedAt: '2026-11-04T08:30:00.000Z' }
        return json(route, { app })
      }
      if (path.endsWith('/test-accounts') && method === 'POST') return add(route)
      const ofAccount = /\/test-accounts\/([^/]+)\/(sign-in|check)$/.exec(path)
      if (ofAccount && method === 'POST') return onOneAccount(route, ofAccount[1], ofAccount[2])
      const ofWindow = /\/sign-in-windows\/([^/]+)(?:\/(\w+))?$/.exec(path)
      return ofWindow ? inWindow(route, method, ofWindow[1], ofWindow[2]) : null
    },
  }
}
