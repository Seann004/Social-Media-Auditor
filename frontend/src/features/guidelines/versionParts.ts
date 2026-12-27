/** "1.0 (Excel Import)" → number "1.0" and note "Excel Import": the note says how the checklist was made. */
export function versionParts(version: string | null | undefined): { number: string; note: string | null } {
  const text = (version ?? '').trim()
  const match = /^(.*?)\s*\((.*)\)\s*$/.exec(text)
  if (!match) return { number: text, note: null }
  return { number: match[1].trim(), note: match[2].trim() || null }
}
