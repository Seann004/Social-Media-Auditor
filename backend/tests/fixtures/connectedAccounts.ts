import type { AppRepository } from '../../src/features/evidence/appRepository.js'
import { sealSignIn, type SavedSignIn } from '../../src/features/evidence/appSignIn.js'
import type { TestAccount } from '../../src/features/evidence/appTypes.js'
import { ADULT_PASSWORD, PROJECT_ID, TEEN_PASSWORD, type AppWorld } from './appWorld.js'

/** Leaves an account of the practice app as Connect does: a person signed it in, and its sign-in is kept. */
export async function connectAccount(world: AppWorld, appRepo: AppRepository, { id, label, loginName, ageGroup }: TestAccount): Promise<void> {
  const password = ageGroup === 'adult' ? ADULT_PASSWORD : TEEN_PASSWORD
  const answer = await fetch(`${world.social.url}/login`, { method: 'POST', body: new URLSearchParams({ username: loginName, password }), redirect: 'manual' })
  const value = /sid=([0-9a-f]+)/.exec(answer.headers.get('set-cookie') ?? '')?.[1]
  if (value === undefined) throw new Error(`${label} could not sign in`)
  const signIn: SavedSignIn = { cookies: [{ name: 'sid', value, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] }
  await appRepo.setSavedSignIn(id, sealSignIn(signIn, world.secretKey, PROJECT_ID, id))
  await appRepo.updateTestAccount(id, { connection: 'connected', connectionCheckedAt: new Date().toISOString() })
}
