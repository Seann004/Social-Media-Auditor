import { isQuoteVerified } from '../evidence/quotes.js'

/**
 * Marks each item whose word-for-word clause quote cannot be found in the document text.
 * Returns new items; the list given is left unchanged.
 */
export function markUnfoundQuotes<T extends { verbatimClauseText: string }>(
  items: readonly T[],
  documentText: string,
): (T & { quoteFound: boolean })[] {
  return items.map((item) => ({
    ...item,
    quoteFound: item.verbatimClauseText.trim() !== '' && isQuoteVerified(item.verbatimClauseText, documentText),
  }))
}
