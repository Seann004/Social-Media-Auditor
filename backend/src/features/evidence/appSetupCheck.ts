/**
 * What a project's test accounts cannot prove, said before a run: the setup checklist. Nothing here names an app.
 */
import type { AgentAccount } from './appTypes.js'

export function setupWarnings(accounts: readonly AgentAccount[]): string[] {
  if (accounts.length === 0) return ['No test account: nothing in the app can be checked.']
  const warnings: string[] = []
  const untouchedTeens = accounts.filter((a) => a.ageGroup === 'under_18' && a.untouched === true)
  if (untouchedTeens.length === 0) {
    warnings.push('No untouched under-18 test account: defaults for children can only be proven from help pages, not in the app.')
  } else if (untouchedTeens.every((a) => a.age === null)) {
    warnings.push('The untouched under-18 test account has no exact age: defaults that differ by age (under 16, 16 to 17) cannot be told apart.')
  }
  if (accounts.length === 1) {
    warnings.push('Only one test account: items about what one account sees of, or can do to, another cannot be checked.')
  }
  return warnings
}
