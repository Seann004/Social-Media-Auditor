import { readRule, type Duty, type Quantity } from './ruleWords.js'
import type { Change } from './types.js'

/** What a change does to the people who must follow the rule. `different`: a change that is neither stricter nor looser. */
export type Direction = 'stricter' | 'looser' | 'same' | 'different'

export interface Meaning {
  direction: Direction
  reason: string
  by: 'rules' | 'ai'
}

type Verdict = Pick<Meaning, 'direction' | 'reason'>
type Judged = Pick<Change, 'type'> & { before: Pick<NonNullable<Change['before']>, 'text'> | null; after: Pick<NonNullable<Change['after']>, 'text'> | null }

export const EXCEPTION = /\b(except|unless|exempt\w*|exception|other than|not apply|excluding)\b/i
/** "No provider shall …" turns the rule around. "No later than …" does not. */
export const NOBODY = /\b(?:no (?!(?:later|more|less|fewer|longer|earlier) than\b)|nobody\b|none\b|neither\b|nor\b|never\b|without\b)/i
/** The number belongs to a permission, to a notice given ahead, or to a way for people to act: more can be better. */
const TURNS = /\b(before|prior to|ahead of|in advance|allow(?:s|ed|ing)?|able to|permitted to|entitled|right to|may|can|until)\b/
/** The people that a service protects, with a duty or a time limit of their own. */
const PEOPLE_ACT = /^(?:the |an? |any |each |every |all )?(?:users?|parents?|guardians?|child|children|minors?|customers?|complainants?) §/
/** How big a service is: that decides who must follow the rule, not how much they must do. */
const SIZE_RIGHT = /^\s*(?:[\p{L}-]+ ){0,3}(?:users?|customers?|employees|staff|people|persons|members|accounts|subscribers|visitors)\b/u
const SIZE_LEFT = /\b(?:turnover|revenue|income|with)\b[^.;,]*$/
const MONEY_PENALTY = /\b(?:fines?|penalt\w+)\b[^.;,]*$/
const PRISON = /\b(?:imprison\w*|prison|jail)\b/
const IN_PRISON = /^\s*(?:in|of) (?:imprison\w*|prison|jail)\b/
const PENALTY = /\b(?:fines?|penalt\w+)\b/
const LIABILITY = /\b(?:liab\w+|offen[cs]es?|guilty|immun\w+)\b/i
/** "Shall" that explains the document itself and asks nothing of anybody. */
const EXPLAINS = /\b(?:shall|must|should) (?:have the (?:\w+ )?meanings?|be (?:construed|interpreted|deemed|cited|read (?:together|as|in))|(?:come|enter) into (?:force|operation|effect)|take effect)\b/i
/** Words that are a duty in one sentence and an explanation in the next. */
const UNSURE_DUTY = /^(?:cannot|can not|may not|needs? to|(?:has|have) to)$/
const REFERENCE = /\b(section|clause|article|part|chapter|annex|appendix|schedule|standard|principle|paragraph|rule|regulation|subsection|table|figure|page)s?\s*$/
const AT_MOST = /\b(within|no later than|not later than|no more than|not more than|at most|maximum of|not exceed(?:ing)?|no longer than|not longer than)\s*(?:the |an? |rm ?|\$|€|£)*$/
const MORE_THAN = /\b(more than|longer than|beyond)\s*$/
const EVERY = /\b(every|once (?:every|in|per)|each)\s*$/
const AT_LEAST = /\b(at least|minimum(?: of)?|no less than|not less than|no fewer than)\s*(?:the |an? )?$/
const UNDER_AGE = /\b(under|below|younger than|under the age of|below the age of)\s*$/
const ABOUT_PEOPLE = /\b(age|aged|old|child|children|minors?|users?|persons?|people|accounts?)\b/
const OR_OVER = /^\s*(?:years? (?:old|of age))?\s*(?:or|and) (?:over|older|above)\b/
const ADMITS = /\b(only|may|allowed|permitted)\b/
/** A line in capitals without a full stop, such as "3. AGE VERIFICATION". */
const IN_CAPITALS = /^(?=(?:.*\p{Lu}){3})[^\p{Ll}]{4,120}(?<![.;:,])$/u
const ITEM_NUMBER = /^\s*(?:\(?[\dA-Za-z]{1,3}(?:\.\d+)*[.)](?!\d)\s*|\d+(?:\.\d+)*\s+)/
const SAYS_SOMETHING = /\b(?:not|no|only|never|except|ban|banned|prohibited)\b/i

const verdict = (direction: Direction, reason: string): Verdict => ({ direction, reason })

function weighDuty(old: Duty, now: Duty): Verdict {
  const said = `"${old.text}" became "${now.text}"`
  if (old.forbids === now.forbids) {
    if (old.level === now.level) return verdict('same', `${said}. Both have the same force.`)
    return now.level > old.level ? verdict('stricter', `${said}, which is a stronger duty.`) : verdict('looser', `${said}, which is a weaker duty.`)
  }
  if (now.forbids && old.level <= 1) return verdict('stricter', `${said}: what was allowed is now ruled out.`)
  if (old.forbids && now.level <= 1) return verdict('looser', `${said}: what was ruled out is now allowed.`)
  return verdict('different', `${said}: the rule now says the opposite.`)
}

const isTime = ({ unit }: Quantity): boolean => unit === 'hours' || unit === 'working hours'

/** Whether the number is the size of a penalty. 'unclear': the sentence has one that the number may belong to. */
function penaltyRole(quantity: Quantity, sentence: string): 'amount' | 'unclear' | 'none' {
  if (isTime(quantity)) return PRISON.test(quantity.left) ? 'amount' : IN_PRISON.test(quantity.right) ? 'unclear' : 'none'
  return MONEY_PENALTY.test(quantity.left) ? 'amount' : PENALTY.test(sentence) ? 'unclear' : 'none'
}

/** A limit on what a service does. Null when the number has another role. */
function weighLimit(old: Quantity, said: string, bigger: boolean, forbids: boolean): Verdict | null {
  const size = `The limit is ${bigger ? 'wider' : 'tighter'}`
  if (forbids) return MORE_THAN.test(old.left) ? verdict(bigger ? 'looser' : 'stricter', `${size}: ${said}.`) : null
  if (AT_MOST.test(old.left)) return verdict(bigger ? 'looser' : 'stricter', `${isTime(old) ? (bigger ? 'There is more time' : 'There is less time') : size}: ${said}.`)
  if (EVERY.test(old.left)) return verdict(bigger ? 'looser' : 'stricter', `It is needed ${bigger ? 'less' : 'more'} often: ${said}.`)
  if (AT_LEAST.test(old.left)) return verdict(bigger ? 'stricter' : 'looser', `The minimum is ${bigger ? 'higher' : 'lower'}: ${said}.`)
  return null
}

/** Null when the number's role in the rule is not clear. `rest` is the sentence without its duties and numbers. */
function weighQuantity(old: Quantity, now: Quantity, sentence: string, rest: string, forbids: boolean): Verdict | null {
  const said = `"${old.text}" became "${now.text}"`
  if (REFERENCE.test(old.left) && REFERENCE.test(now.left)) return verdict('same', `Only a reference changed: ${said}. Check that it still points to the right rule.`)
  if (old.unit !== now.unit || EXCEPTION.test(sentence)) return null
  const bigger = now.amount > old.amount
  if (now.amount === old.amount) return verdict('same', `${said}, which is the same amount.`)
  const penalty = penaltyRole(old, sentence)
  if (penalty !== 'none') return penalty === 'amount' && AT_MOST.test(old.left) ? verdict(bigger ? 'stricter' : 'looser', `The penalty is ${bigger ? 'higher' : 'lower'}: ${said}.`) : null
  if (OR_OVER.test(old.right) && ADMITS.test(sentence)) return verdict(bigger ? 'stricter' : 'looser', `The age limit is ${bigger ? 'higher' : 'lower'}: ${said}.`)
  if (TURNS.test(sentence) || PEOPLE_ACT.test(rest) || SIZE_RIGHT.test(old.right) || (!isTime(old) && SIZE_LEFT.test(old.left))) return null
  if ((/\bwithin\b/.test(old.left) || EVERY.test(old.left)) && !isTime(old)) return null
  const limit = weighLimit(old, said, bigger, forbids)
  if (limit) return limit
  return UNDER_AGE.test(old.left) && ABOUT_PEOPLE.test(sentence) ? verdict(bigger ? 'stricter' : 'looser', `The rule now covers ${bigger ? 'more' : 'fewer'} young people: ${said}.`) : null
}

function addUp(verdicts: readonly Verdict[]): Verdict {
  const real = verdicts.filter((v) => v.direction !== 'same')
  if (real.length === 0) return verdicts[0] ?? verdict('same', 'Only punctuation or capital letters changed.')
  const reason = real.map((v) => v.reason).join(' ')
  const directions = new Set(real.map((v) => v.direction))
  return directions.size === 1 ? verdict(real[0].direction, reason) : verdict('different', `One part is stricter and another is looser. ${reason}`)
}

const joined = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}<>≤≥=$€£%]+/gu, '')
const numbersOf = (text: string): string => (text.match(/\d+(?:[.,]\d+)*/g) ?? []).join(' ')

/** The same letters in the same order: a word was only split, joined or hyphenated, as at the end of a line. */
const isSameLetters = (before: string, after: string): boolean => joined(before) === joined(after) && numbersOf(before) === numbersOf(after)

function weighRewording(before: string, after: string): Verdict | null {
  if (isSameLetters(before, after)) return verdict('same', 'Only spaces, punctuation or capital letters changed.')
  const [old, now] = [readRule(before), readRule(after)]
  if (old.rest !== now.rest || old.duties.length !== now.duties.length || old.quantities.length !== now.quantities.length) return null
  const duties = old.duties.flatMap((d, i) => (d.text === now.duties[i].text ? [] : [[d, now.duties[i]] as const]))
  const amounts = old.quantities.flatMap((q, i) => (q.text === now.quantities[i].text ? [] : [[q, now.quantities[i]] as const]))
  if (duties.length + amounts.length === 0) return addUp([])
  // "May only" sets a limit: it is no permission that could become a duty.
  if (NOBODY.test(old.rest) || (duties.length > 0 && /\bonly\b/.test(old.rest))) return null
  const forbids = [...old.duties, ...now.duties].some((d) => d.forbids)
  const quantities = amounts.map(([q, next]) => weighQuantity(q, next, before.toLowerCase(), old.rest, forbids))
  if (quantities.includes(null)) return null
  return addUp([...duties.map(([d, next]) => weighDuty(d, next)), ...(quantities as Verdict[])])
}

function isHeading(text: string): boolean {
  const title = text.replace(ITEM_NUMBER, '').trim()
  if (!IN_CAPITALS.test(title) || SAYS_SOMETHING.test(title)) return false
  const { duties, quantities } = readRule(title)
  return duties.length + quantities.length === 0
}

/** A whole passage that came or went. Null when it sets no clear duty. */
function weighPassage(text: string, isNew: boolean): Verdict | null {
  if (isHeading(text)) return verdict('same', `A heading was ${isNew ? 'added' : 'deleted'}. It sets no rule by itself.`)
  const levels = readRule(text).duties.filter((d) => !UNSURE_DUTY.test(d.text)).map((d) => d.level)
  if ([EXCEPTION, NOBODY, LIABILITY, EXPLAINS].some((way) => way.test(text)) || levels.includes(0) || !levels.some((level) => level >= 3)) return null
  const what = levels.includes(4) ? 'requirement' : 'recommendation'
  return isNew ? verdict('stricter', `A new ${what} was added.`) : verdict('looser', `A ${what} was deleted.`)
}

/** Moved text can be reworded too. Its printed number is no part of what it says. */
function weighMoved(before: string, after: string): Verdict | null {
  const [old, now] = [before, after].map((text) => text.replace(ITEM_NUMBER, ''))
  return isSameLetters(old, now) ? verdict('same', 'The text moved. Its words did not change.') : weighRewording(old, now)
}

/** What a change means, when fixed rules can tell. Null when it takes reading. */
export function meaningByRules({ type, before, after }: Judged): Meaning | null {
  const found =
    type === 'moved' && before && after ? weighMoved(before.text, after.text)
    : before && after ? weighRewording(before.text, after.text)
    : weighPassage((after ?? before)?.text ?? '', after !== null)
  return found && { ...found, by: 'rules' }
}
