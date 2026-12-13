/**
 * The links an app shows to its own help, safety and policy pages (Help Center, Safety Center, Privacy Policy, Community
 * Guidelines, a parents' guide). Picked by the link's visible name, for any platform: no list of sites. The check's AI never
 * opens them; SafetyAudit reads them after the check, with no AI, as proof for the judge.
 */
import type { AppView } from './appTypes.js'
import { APP_MAX_HELP_LINKS } from './config.js'

export interface HelpLink {
  name: string
  url: string
}

/** Words of a help, safety or policy page's link. "Family Pairing" (a setting) is not one; a "Family guide" is. */
const HELP_NAME = new RegExp(
  [
    String.raw`\bhelp\b`,
    String.raw`\bsupport\b`,
    String.raw`\bsafety (cent(er|re)|tips|resources)\b`,
    String.raw`\b(teen|youth|child|children's|online) safety\b`,
    String.raw`\bprivacy (policy|cent(er|re))\b`,
    String.raw`\bcommunity (guidelines|standards)\b`,
    String.raw`\btransparency (cent(er|re)|reports?)\b`,
    String.raw`\b(parents?|parents'|family|families|guardians?|guardians') guide\b`,
  ].join('|'),
  'i',
)

function webAddress(href: string | null): string | null {
  if (href === null) return null
  try {
    const url = new URL(href)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

/** Whether a link's name reads like the company's help, safety, policy or transparency page. */
export function isHelpName(name: string): boolean {
  return HELP_NAME.test(name)
}

/** The help links on a page: links (with a web address) whose name reads like a help, safety or policy page. */
export function helpLinksOf(view: AppView): HelpLink[] {
  return view.elements.flatMap((el) => {
    const url = el.role === 'link' ? webAddress(el.href) : null
    return url !== null && HELP_NAME.test(el.name) ? [{ name: el.name.trim(), url }] : []
  })
}

/** The known help links with the new ones added: each address once, and no more than `max` in all. */
export function withHelpLinks(known: readonly HelpLink[], found: readonly HelpLink[], max: number = APP_MAX_HELP_LINKS): HelpLink[] {
  const urls = new Set(known.map((l) => l.url))
  const added = found.filter((l) => {
    if (urls.has(l.url)) return false
    urls.add(l.url)
    return true
  })
  return [...known, ...added].slice(0, max)
}
