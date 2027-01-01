/** A day as the rest of the app shows it, such as "2 Jan 2027". */
export const dayOf = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** A question as the send-back lists show it: its code, then its text. */
export function questionText(items: readonly { id: string; itemCode?: string | null; text: string }[], itemId: string): string {
  const found = items.find((i) => i.id === itemId)
  return found ? `${found.itemCode ? `${found.itemCode} ` : ''}${found.text}` : 'A question that is no longer in this audit'
}
