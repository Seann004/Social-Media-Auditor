/**
 * Severity for a generated check, worked out from two facts Claude reports about it rather than chosen by Claude:
 * whether the document states it as a requirement or only recommends it, and whether failing it could directly
 * expose a child to harm. A fact that is missing or unreadable counts as "requirement" / "no direct harm".
 */

export type Severity = 'critical' | 'major' | 'minor'
export type Level = 'requirement' | 'recommendation'

/** The first word of a text, lower-cased, or null for anything that is not text. */
function firstWord(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return raw.trim().split(/[^a-z]+/i)[0]?.toLowerCase() || null
}

/** "requirement" or "recommendation", in any capitals and with punctuation; anything else is unreadable. */
export function readLevel(raw: unknown): Level | null {
  const word = firstWord(raw)
  return word === 'requirement' || word === 'recommendation' ? word : null
}

const HARM_WORDS = new Map<string, boolean>([['yes', true], ['true', true], ['no', false], ['false', false]])

/** A true/false fact given as a boolean, or as yes/no or true/false text; anything else is unreadable. */
export function readHarm(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw
  const word = firstWord(raw)
  return word === null ? null : HARM_WORDS.get(word) ?? null
}

/** requirement + harm = critical; requirement or harm alone = major; neither = minor. */
export function severityFor(level: Level | null, directHarm: boolean | null): Severity {
  const required = (level ?? 'requirement') === 'requirement'
  const harmful = directHarm ?? false
  if (required && harmful) return 'critical'
  return required || harmful ? 'major' : 'minor'
}
