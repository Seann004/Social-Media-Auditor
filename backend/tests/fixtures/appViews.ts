import type { AppElement, AppView } from '../../src/features/evidence/appTypes.js'

/** Pages of an app as the check loop reads them, made without a browser. */
let refs = 0
export function control(role: string, name: string, extra: Partial<AppElement> = {}): AppElement {
  refs += 1
  return { ref: `e${refs}`, role, name, tag: role === 'link' ? 'a' : 'button', inputType: null, href: null, groupId: null, state: {}, contextText: '', ...extra }
}
export const button = (name: string): AppElement => control('button', name)
export const link = (name: string): AppElement => control('link', name)
export const passwordField = control('textbox', 'Password', { tag: 'input', inputType: 'password' })

export function view(elements: AppElement[], extra: Partial<AppView> = {}): AppView {
  const hasPasswordField = elements.some((el) => el.inputType === 'password')
  return { url: 'https://www.app.test/', title: 'App', text: elements.map((el) => el.name).join(' '), elements, frameUrls: [], hasPasswordField, ...extra }
}
