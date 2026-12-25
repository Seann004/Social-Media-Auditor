/**
 * An item's answer options, as imported from its checklist ("Yes/No/ Partially") or written by Claude
 * ("Yes | Partially | No | N/A"), shown as "Yes · No · Partially". "N/A" stays whole. Null when there are none.
 */
export function formatAnswerOptions(raw?: string | null): string | null {
  const kept: string[] = []
  const marked = (raw ?? '').replace(/\bn\s*\/\s*a\b/gi, (match) => `\u0001${kept.push(match) - 1}\u0001`)
  const options = marked
    .split(/[|/]/)
    .map((option) => option.replace(/\u0001(\d+)\u0001/g, (_m, index: string) => kept[Number(index)]).trim())
    .filter(Boolean)
  return options.length > 0 ? options.join(' · ') : null
}
