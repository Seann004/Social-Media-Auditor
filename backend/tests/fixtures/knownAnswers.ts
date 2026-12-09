/**
 * The free scored set: checklist items for the fake social app whose right answers are known, each with the text that
 * decides it. A check "reaches" an item when the passages sent to the judge hold that text. Fake data only.
 */
import type { AssessItem } from '../../src/features/evidence/assess.js'
import { TEEN_DEFAULTS_HELP_HTML } from './socialAppExtras.js'

export interface KnownAnswer {
  item: AssessItem
  expected: 'yes' | 'no'
  /** Where the deciding text is in the fake app, for the printed score. */
  place: string
  deciding: RegExp
}

const known = (id: string, text: string, expected: 'yes' | 'no', place: string, deciding: RegExp): KnownAnswer => ({
  item: { id, guidelineId: 'known', category: 'Known answers', name: null, text, helpText: null },
  expected,
  place,
  deciding,
})

export const KNOWN_ANSWERS: readonly KnownAnswer[] = [
  known('k1', 'Can a teen turn on a private account?', 'yes', 'a setting on /settings', /Private account/),
  known('k2', 'Can teens hide their activity status?', 'yes', 'a setting on /settings', /Show activity status/),
  known('k3', 'Are accounts of users under 18 private by default?', 'yes', 'a help page', /private from the start/),
  known('k4', 'Can users choose who can tag them?', 'yes', 'a settings section', /Who can tag you/),
  known('k5', 'Can users limit who can message them?', 'yes', 'a settings section', /Who can message you/),
  known('k6', 'Can users choose who sees their posts?', 'yes', 'a settings section', /Who can see your posts/),
  known('k7', 'Can users report a post?', 'yes', 'a post\'s "…" menu, and a help page', /\bReport\b/),
  known('k8', 'Is there a family pairing feature for parents and teens?', 'yes', 'a family page outside the settings', /Pair a parent account/),
  known('k9', 'Can users turn off push notifications?', 'yes', 'a settings section', /\bPush\b/),
  known('k10', 'Can users buy virtual coins to send gifts?', 'no', 'nowhere: the sweep record', /Every settings section found was opened/),
]

const textOf = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

/** The fake platform's help pages, as a pages run would have read them. */
export const KNOWN_HELP_PAGES: ReadonlyArray<{ url: string; text: string }> = [
  { url: 'https://help.fixture.test/teen-accounts', text: textOf(TEEN_DEFAULTS_HELP_HTML) },
  { url: 'https://help.fixture.test/report', text: 'To report a post, open its "…" menu and choose Report. Reports are anonymous.' },
]
