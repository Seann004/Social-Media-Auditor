/** Where an auditor finds an item's evidence, as the chip and the audit line name it. Blank or unknown gives nothing. */
const LABELS: Record<string, string> = {
  product: 'On the product',
  documents: 'Needs company documents',
}

export function evidenceLabel(source?: string | null): string | null {
  return (source && LABELS[source]) || null
}
