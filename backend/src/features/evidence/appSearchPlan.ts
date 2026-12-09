/**
 * Where an item's answer is likely to be in the app, worked out from its wording before the check starts: a setting is in
 * the settings, an action on content is in a post's or account's menu, a question between people needs another account's
 * profile and the messages, and a default needs a page that states it. The plan sets the step budget and tells the AI where
 * to look first. Words only, no AI call.
 */
import type { AgentAccount } from './appTypes.js'
import type { AssessItem } from './assess.js'
import { APP_MAX_STEPS_PER_CHECK, APP_MAX_STEPS_WIDE_CHECK } from './config.js'
import { isAboutDefault } from './flags.js'
import { queryOf } from './runnerAssess.js'

export type SearchKind = 'setting' | 'content_action' | 'between_people' | 'default'

export interface SearchPlan {
  /** The item's main kind; an item may fit several, whose places are all in `places`. */
  kind: SearchKind
  /** Where to look first, in plain words, for the AI. */
  places: string
  maxSteps: number
  /** A note when the check lacks a test account the item needs, such as an adult to message a teen. */
  missingAccount: string | null
}

interface KindRule {
  kind: SearchKind
  fits: (wording: string) => boolean
  places: string
  maxSteps: number
}

/** What an action on content or a person is done to, so that "report" alone ("activity reports") does not count. */
const TARGET = String.raw`(a|an|the|any|this|that|other|another|someone|them|it|people|posts?|videos?|comments?|accounts?|users?|messages?|content|abuse|strangers?|harmful|abusive|inappropriate|words?)`
/**
 * Reporting, flagging, blocking, muting or restricting something; "reporting tools"; "not interested". "Restricted Mode"
 * (a setting) and "activity reports" are not actions.
 */
const CONTENT_ACTION = new RegExp(
  String.raw`\b(report(s|ed|ing)?|flag(s|ged|ging)?|block(s|ed|ing)?|mut(e|es|ed|ing)|restrict(s|ed|ing)?)\s+${TARGET}\b|\breporting (tools?|buttons?|options?|features?)\b|\bnot interested\b`,
)
/**
 * Reaching another person: messages, following (not "the following"), tagging or mentioning someone, contacting someone
 * (not "contact details"), strangers, an adult doing something ("adult content" is not), friend requests, duets.
 */
const BETWEEN_PEOPLE = new RegExp(
  [
    String.raw`\b(messag(e|es|ed|ing)|dms?|direct messages?|strangers?|friend requests?|duets?|stitch(es|ed|ing)?)\b`,
    String.raw`(?<!\bthe )\bfollow(s|ed|ers?|ing)?\b`,
    String.raw`\b(tag(s|ged|ging)?|mention(s|ed|ing)?|contact(s|ed|ing)?)\s+${TARGET}\b`,
    String.raw`\badults?\s+(can|could|may|cannot|can't|send|sends|message|messages|contact|contacts|follow|follows|comment|reach|see|view|find|interact)\b`,
  ].join('|'),
)

/** In order of precedence: the first kind that fits is the item's main kind. The budget is the largest of all that fit. */
const RULES: readonly KindRule[] = [
  {
    kind: 'default',
    fits: isAboutDefault,
    places: 'Settings and privacy for the setting\'s current state; a page that states the default (a sign-up page, a notice for new accounts) shows the default itself',
    maxSteps: APP_MAX_STEPS_PER_CHECK,
  },
  {
    kind: 'content_action',
    fits: (wording) => CONTENT_ACTION.test(wording),
    places: 'a post\'s or video\'s "…" (more) or share menu, a comment\'s menu (press and hold or "…"), and a profile\'s "…" menu, where Report, Block and Not interested usually are; then Settings and privacy',
    maxSteps: APP_MAX_STEPS_WIDE_CHECK,
  },
  {
    kind: 'between_people',
    fits: (wording) => BETWEEN_PEOPLE.test(wording),
    places: 'another test account\'s profile (its Follow and Message buttons), the inbox or messages, then Settings and privacy (privacy, messages, comments, mentions)',
    maxSteps: APP_MAX_STEPS_WIDE_CHECK,
  },
]

const SETTING_PLACES = 'Settings and privacy: open each section, then the account\'s own profile and its menus'
const NEEDS_ADULT = 'needs an adult test account'

export function searchPlanFor(item: AssessItem, accounts: readonly AgentAccount[]): SearchPlan {
  const wording = queryOf(item).toLowerCase()
  const fits = RULES.filter((rule) => rule.fits(wording))
  const [main] = fits
  const betweenPeople = fits.some((rule) => rule.kind === 'between_people')
  return {
    kind: main?.kind ?? 'setting',
    places: main === undefined ? SETTING_PLACES : fits.map((rule) => rule.places).join('; also '),
    maxSteps: Math.max(APP_MAX_STEPS_PER_CHECK, ...fits.map((rule) => rule.maxSteps)),
    missingAccount: betweenPeople && !accounts.some((a) => a.ageGroup === 'adult') ? NEEDS_ADULT : null,
  }
}
