/** An action whose target the AI gave by the control's name instead of its ref. */
import type { AppAction, AppView } from './appTypes.js'

const plain = (text: string): string => text.trim().replace(/^["'“]+|["'”]+$/g, '').trim().toLowerCase()

/**
 * The same action with the control's ref, when exactly one control in view has that name. A live run named its "Privacy" tab
 * six times, and each was refused. Any other action stays as it is. The safety rules are asked afterwards, about the control found.
 */
export function withNamedRef<T extends AppAction>(action: T, view: Pick<AppView, 'elements'> | null): T {
  const ref = 'ref' in action ? action.ref : undefined
  if (ref === undefined || view === null || view.elements.some((el) => el.ref === ref)) return action
  const name = plain(ref)
  const named = name === '' ? [] : view.elements.filter((el) => plain(el.name) === name)
  return named.length === 1 && named[0] !== undefined ? { ...action, ref: named[0].ref } : action
}
