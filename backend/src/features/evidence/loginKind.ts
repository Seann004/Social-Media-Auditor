import type { AgentAccount, TestAccount } from './appTypes.js'

/** Which sign-in option a saved login fits. Only the kind ever reaches the AI, never the login itself. */
export type LoginKind = 'email' | 'phone' | 'username'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** Digits with the usual separators, an optional leading +, and at least 7 digits. */
const PHONE = /^\+?[\d\s().-]+$/
const MIN_PHONE_DIGITS = 7

export function loginKindOf(loginName: string): LoginKind {
  const name = loginName.trim()
  if (EMAIL.test(name)) return 'email'
  if (PHONE.test(name) && name.replace(/\D/g, '').length >= MIN_PHONE_DIGITS) return 'phone'
  // Anything else, an empty name included, is the username option: the one every app offers.
  return 'username'
}

/** What the AI may know about a test account: its login name becomes only its kind. */
export function agentAccountOf(account: TestAccount): AgentAccount {
  return { id: account.id, label: account.label, ageGroup: account.ageGroup, age: account.age, handles: [...account.handles], loginKind: loginKindOf(account.loginName), untouched: account.untouched }
}
