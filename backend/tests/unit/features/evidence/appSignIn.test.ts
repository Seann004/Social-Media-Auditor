import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  appCookies,
  createSignInStore,
  openSignIn,
  sealSignIn,
  type SavedCookie,
  type SignInRepo,
} from '../../../../src/features/evidence/appSignIn.js'
import { encryptSecret, secretAad } from '../../../../src/features/evidence/secrets.js'
import type { AppSource } from '../../../../src/features/evidence/appTypes.js'

const KEY = randomBytes(32)
const OTHER_KEY = randomBytes(32)
const PROJECT = 'project-1'
const ACCOUNT = 'account-1'

function cookie(name: string, domain: string, value = 'v'): SavedCookie {
  return { name, value, domain, path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }
}

const app: AppSource = {
  id: 'src-1',
  projectId: PROJECT,
  appUrl: 'https://www.app.test/',
  loginDomains: ['login.app.test'],
  updatedBy: null,
  updatedAt: '2026-12-12T00:00:00Z',
}

const SID = cookie('sid', '.app.test', 'session-123')
const LOGIN = cookie('auth', 'login.app.test')
const TRACKER = cookie('track', '.ads.example')

/** An in-memory repo; `fail` makes every call throw. */
function memoryRepo(fail = false): SignInRepo & { blobs: Map<string, string | null> } {
  const blobs = new Map<string, string | null>()
  return {
    blobs,
    async getSavedSignIn(id) {
      if (fail) throw new Error('db down')
      return blobs.get(id) ?? null
    },
    async setSavedSignIn(id, blob) {
      if (fail) throw new Error('db down')
      blobs.set(id, blob)
    },
  }
}

describe('appCookies', () => {
  it('keeps cookies of the app address and its sign-in domains, drops other sites', () => {
    expect(appCookies([SID, LOGIN, TRACKER], app.appUrl, app.loginDomains)).toEqual([SID, LOGIN])
  })

  it("keeps the app's cookie when the app is on plain http or its own port (cookies ignore the port)", () => {
    const local: SavedCookie = { ...SID, domain: '127.0.0.1' }
    const elsewhere: SavedCookie = { ...SID, domain: '127.0.0.2' }
    expect(appCookies([local, elsewhere], 'http://127.0.0.1:4321/login', [])).toEqual([local])
  })
})

describe('sealSignIn and openSignIn', () => {
  it('round trips the cookies for the same key, project and account', () => {
    const blob = sealSignIn([SID, LOGIN], KEY, PROJECT, ACCOUNT)
    expect(openSignIn(blob, KEY, PROJECT, ACCOUNT)).toEqual([SID, LOGIN])
  })

  it('does not hold the cookie values in clear', () => {
    expect(sealSignIn([SID], KEY, PROJECT, ACCOUNT)).not.toContain('session-123')
  })

  it.each([
    ['another key', OTHER_KEY, PROJECT, ACCOUNT],
    ['another project', KEY, 'project-2', ACCOUNT],
    ['another account', KEY, PROJECT, 'account-2'],
  ])('gives nothing for %s', (_label, key, project, account) => {
    const blob = sealSignIn([SID], KEY, PROJECT, ACCOUNT)
    expect(openSignIn(blob, key, project, account)).toBeNull()
  })

  it('gives nothing for a blob sealed under the password label', () => {
    const passwordBlob = encryptSecret(JSON.stringify([SID]), KEY, secretAad(PROJECT, ACCOUNT))
    expect(openSignIn(passwordBlob, KEY, PROJECT, ACCOUNT)).toBeNull()
  })

  it('gives nothing for damaged data', () => {
    const blob = sealSignIn([SID], KEY, PROJECT, ACCOUNT)
    expect(openSignIn(blob.slice(0, -6), KEY, PROJECT, ACCOUNT)).toBeNull()
    expect(openSignIn('garbage', KEY, PROJECT, ACCOUNT)).toBeNull()
  })

  it('gives nothing when the sealed text is not a cookie list', () => {
    const blob = encryptSecret('{"not":"cookies"}', KEY, `${secretAad(PROJECT, ACCOUNT)}#sign-in`)
    expect(openSignIn(blob, KEY, PROJECT, ACCOUNT)).toBeNull()
  })
})

describe('createSignInStore', () => {
  it('saves only the app cookies and loads them back', async () => {
    const repo = memoryRepo()
    const store = createSignInStore({ repo, key: KEY, projectId: PROJECT, app })
    await store.save(ACCOUNT, [SID, TRACKER])
    expect(await store.load(ACCOUNT)).toEqual([SID])
  })

  it('clears the saved sign-in when no app cookie is left', async () => {
    const repo = memoryRepo()
    repo.blobs.set(ACCOUNT, sealSignIn([SID], KEY, PROJECT, ACCOUNT))
    const store = createSignInStore({ repo, key: KEY, projectId: PROJECT, app })
    await store.save(ACCOUNT, [TRACKER])
    expect(repo.blobs.get(ACCOUNT)).toBeNull()
    expect(await store.load(ACCOUNT)).toBeNull()
  })

  it('loads nothing for an account with nothing saved', async () => {
    const store = createSignInStore({ repo: memoryRepo(), key: KEY, projectId: PROJECT, app })
    expect(await store.load(ACCOUNT)).toBeNull()
  })

  it('never throws when the repo fails, and logs no cookie value', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const store = createSignInStore({ repo: memoryRepo(true), key: KEY, projectId: PROJECT, app })
    await expect(store.save(ACCOUNT, [SID])).resolves.toBeUndefined()
    await expect(store.load(ACCOUNT)).resolves.toBeNull()
    expect(error.mock.calls.flat().join(' ')).not.toContain('session-123')
    error.mockRestore()
  })
})
