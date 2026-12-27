/**
 * The definition of one check and of the facts each check carries, shared word for word by the first request
 * (which writes the checks) and the review (which checks them against it), so the two cannot drift apart.
 */

/** What one check is, and when to write one check or several. */
export const CHECK_DEFINITION: readonly string[] = [
  'What one check is: one yes/no question that an auditor answers with one verdict, by looking in one place.',
  '- When the document lists what one document, record, notice or screen must contain, write one check that it contains all of them, and list the parts in the help text so the auditor can record which are missing.',
  '- When the document lists separate behaviours, features, settings or harms, or parts that matter to different degrees, write a check for each.',
  '- When part of a requirement can be seen on the service and part needs the provider\'s records (for example "off by default unless a documented reason is recorded"), write a check for each part.',
  '- When the document gives the same advice for several groups (for example age groups), write the check once and name the groups in it. When the advice differs between groups, write checks for each group.',
]

/** The facts a check carries; severity is worked out from level and directHarm in code. */
export const FACT_DEFINITIONS: readonly string[] = [
  '- kind: "list" when the check asks whether something contains everything on a list, otherwise "single";',
  '- level: "requirement" when the document says the service must or should do it, "recommendation" when it offers it only as an example, an option or good practice;',
  "- directHarm: true only when the failure itself puts a child in front of other people or content: the service shows the child to people they do not know, lets others contact or bully them, shows them harmful or age-inappropriate content, or makes their location visible to others. A missing or weak safeguard that would find, report, moderate or respond to harm (detection tools, reporting tools, moderation, enforcement, response times) is not direct harm, and neither is the provider's own collection, use or sharing of data (for example for advertising or with third parties); for both, directHarm is false;",
  '- evidenceSource: "product" when the check can be answered by using the service or reading what it publishes (its screens, settings, privacy notice, terms, help pages), "documents" when it needs records the auditor must ask the provider for (risk or impact assessments, design records, internal policies, training records);',
]
