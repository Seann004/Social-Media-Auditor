/**
 * The proof model: one fixed list of the kinds of claim an app check can make, each with the one rule for what proves it
 * and the highest confidence it can have. The judge and the second check are given the same text, so an answer the judge's
 * rules accept is never withdrawn by a second check that reads proof differently. Nothing here names an app.
 */

export interface ClaimType {
  name: string
  proof: string
  topConfidence: 'high' | 'medium'
}

export const CLAIM_TYPES: readonly ClaimType[] = [
  {
    name: 'exists or can be used',
    proof:
      'a step page shows the control or option by name, with the app\'s own words for what it does. That proves the whole feature those words describe. Flows (pairing, reporting, sending) are never walked to the end on purpose, so not seeing the end of a flow never weakens this proof.',
    topConfidence: 'high',
  },
  {
    name: 'current state of a setting',
    proof: 'a step page shows the setting with its state (on, off, the option chosen) for the account named on that page. It says nothing about any other account.',
    topConfidence: 'high',
  },
  {
    name: 'default for an age group',
    proof:
      'the setting\'s state on a step page of an account marked untouched, of that age group, or a page of the app stating the default. A setting\'s state on an account not marked untouched is never proof of a default.',
    topConfidence: 'high',
  },
  {
    name: 'not offered to an age group',
    proof:
      'a page stating that the feature is not available to that age group (high), or SafetyAudit\'s step line "Every settings section found was opened." for an untouched account of that age group with no page that account opened showing the feature or anything related (medium). Being not offered counts as off, disabled or restricted by default for that age group.',
    topConfidence: 'high',
  },
  {
    name: 'does not exist',
    proof:
      'a page of the app stating that the feature is not there or not available (high), or SafetyAudit\'s step line "Every settings section found was opened." with no page opened showing the feature or anything related, the places listed plausibly covering where such a feature would be (medium).',
    topConfidence: 'high',
  },
  {
    name: 'observed behaviour',
    proof: 'a step page showing the behaviour happening for the test accounts named (what one account sees of, or can do to, another).',
    topConfidence: 'high',
  },
  {
    name: 'help page',
    proof:
      'the app\'s own help or policy page states it. This is what the app says it does, not what the steps showed; it is reported apart from proof seen in the app.',
    topConfidence: 'high',
  },
]

/** The proof model as both prompts carry it. */
export const PROOF_MODEL = [
  'How each kind of claim is proven (the same rules for every app):',
  ...CLAIM_TYPES.map((c) => `- ${c.name}: ${c.proof} Confidence at most "${c.topConfidence}".`),
  'A claim that fits none of these kinds is not proven.',
  'An item claiming something about all, every, none or never (for example "all settings default to the most private option"): one case a page shows that breaks it makes the answer "no", not "partially"; quote that case. "Partially" is for an item that names several separate things of which some were shown and some were not seen at all.',
].join('\n')
