import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  appCookies,
  createSignInStore,
  inAppScope,
  openSignIn,
  sealSignIn,
  type SavedCookie,
  type SavedOrigin,
  type SavedSignIn,
  type SavedSignInStore,
  type SignInRepo,
} from '../../../../src/features/evidence/appSignIn.js'
import { SIGN_IN_MAX_BYTES } from '../../../../src/features/evidence/config.js'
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
  sharedFromProjectId: null,
  updatedBy: null,
  updatedAt: '2026-12-12T00:00:00Z',
}

const SID = cookie('sid', '.app.test', 'session-123')
const LOGIN = cookie('auth', 'login.app.test')
const TRACKER = cookie('track', '.ads.example')

const stored = (origin: string, value = 'v'): SavedOrigin => ({ origin, localStorage: [{ name: 'key', value }] })
const APP_STORAGE: SavedOrigin = { ...stored('https://www.app.test', 'token-456'), indexedDB: [{ name: 'auth', version: 1, stores: [] }] }
const LOGIN_STORAGE = stored('https://login.app.test')
const AD_STORAGE = stored('https://cdn.ads.example')
/** A whole sign-in: the app's cookies, and what the app and its log-in address stored in the browser. */
const SIGN_IN: SavedSignIn = { cookies: [SID, LOGIN], origins: [APP_STORAGE, LOGIN_STORAGE] }
const SIGN_IN_LABEL = `${secretAad(PROJECT, ACCOUNT)}#sign-in`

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

describe('inAppScope', () => {
  it("keeps the cookies and storage of the app and its log-in address, and drops other sites'", () => {
    const all: SavedSignIn = { cookies: [SID, TRACKER, LOGIN], origins: [AD_STORAGE, APP_STORAGE, LOGIN_STORAGE] }
    expect(inAppScope(all, app.appUrl, app.loginDomains)).toEqual(SIGN_IN)
  })
})

describe('sealSignIn and openSignIn', () => {
  it('round trips a whole sign-in for the same key, project and account', () => {
    const blob = sealSignIn(SIGN_IN, KEY, PROJECT, ACCOUNT)
    expect(openSignIn(blob, KEY, PROJECT, ACCOUNT)).toEqual(SIGN_IN)
  })

  it('still opens a sign-in saved before storage was kept: a plain list of cookies', () => {
    const blob = encryptSecret(JSON.stringify([SID, LOGIN]), KEY, SIGN_IN_LABEL)
    expect(openSignIn(blob, KEY, PROJECT, ACCOUNT)).toEqual({ cookies: [SID, LOGIN], origins: [] })
  })

  it("keeps a partitioned cookie's partition, without which the browser would treat it as another cookie", () => {
    const partitioned: SavedCookie = { ...SID, partitionKey: 'https://app.test', _crHasCrossSiteAncestor: false }
    const blob = sealSignIn({ cookies: [partitioned], origins: [] }, KEY, PROJECT, ACCOUNT)
    expect(openSignIn(blob, KEY, PROJECT, ACCOUNT)?.cookies).toEqual([partitioned])
  })

  it('does not hold cookie or storage values in clear', () => {
    const blob = sealSignIn(SIGN_IN, KEY, PROJECT, ACCOUNT)
    expect(blob).not.toContain('session-123')
    expect(blob).not.toContain('token-456')
  })

  it.each([
    ['another key', OTHER_KEY, PROJECT, ACCOUNT],
    ['another project', KEY, 'project-2', ACCOUNT],
    ['another account', KEY, PROJECT, 'account-2'],
  ])('gives nothing for %s', (_label, key, project, account) => {
    const blob = sealSignIn(SIGN_IN, KEY, PROJECT, ACCOUNT)
    expect(openSignIn(blob, key, project, account)).toBeNull()
  })

  it('gives nothing for a blob sealed under the password label', () => {
    const passwordBlob = encryptSecret(JSON.stringify([SID]), KEY, secretAad(PROJECT, ACCOUNT))
    expect(openSignIn(passwordBlob, KEY, PROJECT, ACCOUNT)).toBeNull()
  })

  it('gives nothing for damaged data', () => {
    const blob = sealSignIn(SIGN_IN, KEY, PROJECT, ACCOUNT)
    expect(openSignIn(blob.slice(0, -6), KEY, PROJECT, ACCOUNT)).toBeNull()
    expect(openSignIn('garbage', KEY, PROJECT, ACCOUNT)).toBeNull()
  })

  it.each([
    ['is something else', { not: 'cookies' }],
    ['has a version this server does not know', { v: 3, cookies: [], origins: [] }],
    ['has storage of the wrong shape', { v: 2, cookies: [], origins: [{ origin: 'https://www.app.test' }] }],
  ])('gives nothing when the sealed text %s', (_label, content) => {
    const blob = encryptSecret(JSON.stringify(content), KEY, SIGN_IN_LABEL)
    expect(openSignIn(blob, KEY, PROJECT, ACCOUNT)).toBeNull()
  })
})

describe('a sign-in too big to keep whole', () => {
  const big = 'x'.repeat(SIGN_IN_MAX_BYTES)
  const reopened = (signIn: SavedSignIn): SavedSignIn | null => openSignIn(sealSignIn(signIn, KEY, PROJECT, ACCOUNT), KEY, PROJECT, ACCOUNT)

  it("leaves out the app's browser database first", () => {
    const signIn: SavedSignIn = { cookies: [SID], origins: [{ ...APP_STORAGE, indexedDB: [{ name: 'cache', version: 1, stores: [big] }] }] }
    expect(reopened(signIn)).toEqual({ cookies: [SID], origins: [{ origin: APP_STORAGE.origin, localStorage: APP_STORAGE.localStorage }] })
  })

  it('then leaves out local storage, and always keeps the cookies', () => {
    const signIn: SavedSignIn = { cookies: [SID], origins: [{ ...APP_STORAGE, localStorage: [{ name: 'cache', value: big }] }] }
    expect(reopened(signIn)).toEqual({ cookies: [SID], origins: [] })
  })

  it('stays within the limit once storage is left out', () => {
    const signIn: SavedSignIn = { cookies: [SID], origins: [{ ...APP_STORAGE, localStorage: [{ name: 'cache', value: big }] }] }
    expect(sealSignIn(signIn, KEY, PROJECT, ACCOUNT).length).toBeLessThan(SIGN_IN_MAX_BYTES)
  })
})

describe('createSignInStore', () => {
  it("saves only what is the app's, says so, and loads it back", async () => {
    const store = createSignInStore({ repo: memoryRepo(), key: KEY, projectId: PROJECT, app })
    expect(await store.save(ACCOUNT, { cookies: [SID, TRACKER], origins: [APP_STORAGE, AD_STORAGE] })).toBe(true)
    expect(await store.load(ACCOUNT)).toEqual({ cookies: [SID], origins: [APP_STORAGE] })
  })

  it('clears the saved sign-in when nothing of the app is left in it', async () => {
    const repo = memoryRepo()
    repo.blobs.set(ACCOUNT, sealSignIn(SIGN_IN, KEY, PROJECT, ACCOUNT))
    const store = createSignInStore({ repo, key: KEY, projectId: PROJECT, app })
    expect(await store.save(ACCOUNT, { cookies: [TRACKER], origins: [AD_STORAGE] })).toBe(true)
    expect(repo.blobs.get(ACCOUNT)).toBeNull()
    expect(await store.load(ACCOUNT)).toBeNull()
  })

  it('loads nothing for an account with nothing saved', async () => {
    const store = createSignInStore({ repo: memoryRepo(), key: KEY, projectId: PROJECT, app })
    expect(await store.load(ACCOUNT)).toBeNull()
  })

  describe('whether somebody else stored another sign-in since', () => {
    const other: SavedSignIn = { cookies: [cookie('sid', '.app.test', 'session-789')], origins: [] }
    const world = (): { store: SavedSignInStore; elsewhere: SavedSignInStore; repo: ReturnType<typeof memoryRepo> } => {
      const repo = memoryRepo()
      const storeOf = (): SavedSignInStore => createSignInStore({ repo, key: KEY, projectId: PROJECT, app })
      return { store: storeOf(), elsewhere: storeOf(), repo }
    }

    it("can't be said by a store that has neither loaded nor saved the account's", async () => {
      const { store, elsewhere } = world()
      await elsewhere.save(ACCOUNT, SIGN_IN)
      expect(await store.replacedSince?.(ACCOUNT)).toBeNull()
    })

    it('is no after loading it, and after saving it', async () => {
      const { store, elsewhere } = world()
      await elsewhere.save(ACCOUNT, SIGN_IN)
      await store.load(ACCOUNT)
      expect(await store.replacedSince?.(ACCOUNT)).toBe(false)
      await store.save(ACCOUNT, other)
      expect(await store.replacedSince?.(ACCOUNT)).toBe(false)
    })

    it('is yes once another store saved one, also the same one again, and no after loading that one', async () => {
      const { store, elsewhere } = world()
      await store.save(ACCOUNT, SIGN_IN)
      await elsewhere.save(ACCOUNT, SIGN_IN)
      expect(await store.replacedSince?.(ACCOUNT)).toBe(true)
      await store.load(ACCOUNT)
      expect(await store.replacedSince?.(ACCOUNT)).toBe(false)
    })

    it('counts a first sign-in where there was none, and one that was cleared', async () => {
      const { store, elsewhere, repo } = world()
      await store.load(ACCOUNT)
      expect(await store.replacedSince?.(ACCOUNT)).toBe(false)
      await elsewhere.save(ACCOUNT, SIGN_IN)
      expect(await store.replacedSince?.(ACCOUNT)).toBe(true)
      await store.load(ACCOUNT)
      repo.blobs.set(ACCOUNT, null)
      expect(await store.replacedSince?.(ACCOUNT)).toBe(true)
    })

    it("is asked for each account on its own, and isn't changed by a save that failed", async () => {
      const { store, elsewhere, repo } = world()
      await store.save(ACCOUNT, SIGN_IN)
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const write = vi.spyOn(repo, 'setSavedSignIn').mockRejectedValueOnce(new Error('db down'))
      expect(await store.save(ACCOUNT, other)).toBe(false)
      write.mockRestore()
      error.mockRestore()
      expect(await store.replacedSince?.(ACCOUNT)).toBe(false)
      await elsewhere.save('account-2', other)
      expect(await store.replacedSince?.(ACCOUNT)).toBe(false)
      expect(await store.replacedSince?.('account-2')).toBeNull()
    })

    it("can't be said when the database doesn't answer, and the log has only the kind of error", async () => {
      const { store, repo } = world()
      await store.save(ACCOUNT, SIGN_IN)
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      vi.spyOn(repo, 'getSavedSignIn').mockRejectedValueOnce(new Error('db down with session-123'))
      expect(await store.replacedSince?.(ACCOUNT)).toBeNull()
      expect(error).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(error.mock.calls)).not.toContain('session-123')
      error.mockRestore()
    })
  })

  it("says so when the database refuses, which is not the same as nothing saved, and tells only the kind of error", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const store = createSignInStore({ repo: memoryRepo(true), key: KEY, projectId: PROJECT, app })
    await expect(store.save(ACCOUNT, SIGN_IN)).resolves.toBe(false)
    await expect(store.load(ACCOUNT)).rejects.toThrow(/^The saved sign-in could not be read\.$/)
    const logged = JSON.stringify(error.mock.calls)
    expect(error).toHaveBeenCalledTimes(2)
    expect(logged).toContain('Error')
    for (const secret of ['session-123', 'token-456', 'db down']) expect(logged).not.toContain(secret)
    error.mockRestore()
  })
})
