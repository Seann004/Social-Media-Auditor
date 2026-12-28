import type { ClaudeCallDeps } from '../evidence/claudeCall.js'
import { WHOLE_DOCUMENT_MAX_CHARS } from '../generator/config.js'
import { extractWholeDocument, type GeneratedItem } from '../generator/wholeDocument.js'
import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import type { Draft } from '../guidelineTracking/checklistVersions.js'
import { readableText } from '../guidelineTracking/pdfText.js'
import { TrackingError } from '../guidelineTracking/trackingError.js'
import type { PdfText } from '../guidelineTracking/types.js'
import type { UpdateResult } from './types.js'

const toVersionItem = (item: GeneratedItem): VersionItem => ({
  itemId: item.id,
  itemDescription: item.text,
  category: item.category,
  severity: item.severity,
  reference: item.reference || null,
  itemName: item.itemName || null,
  helpText: item.helpText || null,
  answerOptions: item.answerOptions || null,
  verbatimClauseText: item.verbatimClauseText || null,
  itemCode: item.itemCode || null,
  rowType: 'ITEM',
  evidenceSource: item.evidenceSource,
})

/** A first checklist from a saved PDF, made as in the Generator. Every question is new. */
export async function runCreate(input: { after: PdfText; apiKey: string; signal?: AbortSignal }, deps: ClaudeCallDeps = {}): Promise<{ draft: Draft; result: UpdateResult }> {
  const { after, ...rest } = input
  const text = readableText(after)
  if (text.length > WHOLE_DOCUMENT_MAX_CHARS) throw new TrackingError(400, 'This PDF is too long to make a checklist from in one go. Split it in the Generator.')
  const made = await extractWholeDocument({ ...rest, text }, deps)
  const items = made.items.map(toVersionItem)
  return {
    draft: { items, categories: made.categories },
    result: {
      questions: items.map((item) => ({ itemId: item.itemId, kind: 'new', was: null, now: item, reason: null, changes: [], decision: 'applied' })),
      outcomes: [],
      costUsd: made.costUsd,
      inputTokens: made.inputTokens,
      outputTokens: made.outputTokens,
    },
  }
}
