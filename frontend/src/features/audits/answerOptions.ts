/**
 * An item's answer options as imported from its checklist ("Yes/No/ Partially"), shown as
 * "Yes · No · Partially". Null when there are none.
 */
export function formatAnswerOptions(raw?: string | null): string | null {
  const options = (raw ?? '').split('/').map((option) => option.trim()).filter(Boolean)
  return options.length > 0 ? options.join(' · ') : null
}
