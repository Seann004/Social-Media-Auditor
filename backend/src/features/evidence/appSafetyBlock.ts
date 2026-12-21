/** Pages the system never tries to get past: captcha, 2-factor, bot check, "suspicious activity". */
import { BLOCK_TEXT_PATTERN, BLOCK_TITLE_PATTERN, CONTENT_WORDS } from './access.js'
import type { AppElement, AppView } from './appTypes.js'
import {
  BLOCK_TITLE_EXTRA,
  CAPTCHA_FRAME,
  CODE_BUTTON,
  CODE_FIELD,
  IDENTITY_CHECK,
  NOT_A_SECURITY_CODE,
  STRONG_BLOCK,
  SUSPICIOUS,
  TWO_FACTOR,
} from './appSafetyWords.js'
import { normalised } from './appSafetyText.js'

/** The reason for a verification step: the person can finish it in the audit Chrome window. */
export const IDENTITY_REASON = 'The app asks to verify it is you.'
/** The reason for a locked account or "suspicious activity": nothing a person can clear on the page. */
export const LOCKED_REASON = 'The page reports suspicious activity or a locked account.'

/** The reason for the app's own daily time limit on a test account: nothing to clear until the next day. */
export const TIME_LIMIT_REASON = 'The app says this test account reached its daily time limit.'
/** What an app's daily-limit screen says. A settings page that offers to set a limit, or to remind "when" it is reached, says none of it. */
const TIME_LIMIT = /(?<!\b(?:when|once|if|after|before|until)\b[^.!?]{0,20})\b(?:(?:you(?:'|\u2019)?ve|you have) reached your (?:daily )?(?:time )?limit|reached your daily (?:time )?limit|daily (?:time )?limit (?:reached|is up)|time limit reached)\b/i

/** Whether a person can clear this block on the page (a code, a puzzle, a human check), so the check may wait for them. */
export function isClearableBlock(reason: string): boolean {
  return reason !== LOCKED_REASON && reason !== TIME_LIMIT_REASON
}

const CODE_INPUT_TYPES = [null, 'text', 'tel', 'number', 'password', 'search']

function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => word !== '').length
}

function isCodeInput(element: AppElement): boolean {
  if (element.tag !== 'input' || !CODE_INPUT_TYPES.includes(element.inputType)) return false
  return CODE_FIELD.test(element.name) && !NOT_A_SECURITY_CODE.test(element.name)
}

const isCodeButton = (element: AppElement): boolean => (element.role === 'button' || element.tag === 'button') && CODE_BUTTON.test(element.name)

function softReason(text: string): string | null {
  if (IDENTITY_CHECK.test(text)) return IDENTITY_REASON
  if (BLOCK_TEXT_PATTERN.test(text)) return 'The page asks to prove the visitor is human.'
  if (TWO_FACTOR.test(text)) return 'The page asks for a 2-factor or login code.'
  if (SUSPICIOUS.test(text)) return LOCKED_REASON
  return null
}

/** The plain reason a page cannot be used, or null. */
export function detectBlock(view: AppView): string | null {
  if (view.frameUrls.some((frame) => CAPTCHA_FRAME.test(frame))) return 'The page asks for a captcha.'
  const title = normalised(view.title)
  if (BLOCK_TITLE_PATTERN.test(title) || BLOCK_TITLE_EXTRA.test(title)) return 'The page is a bot check or an access block.'
  const text = normalised(view.text)
  const dialogs = view.elements.filter((el) => el.role === 'dialog' || el.role === 'alertdialog')
  const sparse = wordCount(text) < CONTENT_WORDS || view.elements.some(isCodeInput)
  // The limit screen says little else; a settings page that only describes the limit has much more on it.
  if ((sparse && (TIME_LIMIT.test(text) || TIME_LIMIT.test(view.text))) || dialogs.some((d) => TIME_LIMIT.test(`${d.name} ${d.contextText}`))) return TIME_LIMIT_REASON
  if (STRONG_BLOCK.test(text)) return 'The page asks to prove the visitor is human.'
  // A verification step inside a full page (as some apps show): its button to send the code tells it from settings that only describe one.
  if (IDENTITY_CHECK.test(text) && view.elements.some(isCodeButton)) return IDENTITY_REASON
  for (const dialog of dialogs) {
    const reason = softReason(normalised(`${dialog.name} ${dialog.contextText}`))
    if (reason !== null) return reason
  }
  return sparse ? softReason(text) : null
}
