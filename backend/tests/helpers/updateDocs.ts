import type { VersionItem } from '../../src/features/guidelineTracking/checklistVersionRepository.js'
import { compareDocuments } from '../../src/features/guidelineTracking/compare.js'
import { readPdf } from '../../src/features/guidelineTracking/pdfText.js'
import type { PdfText } from '../../src/features/guidelineTracking/types.js'
import { buildPdf, textPage } from '../fixtures/simplePdf.js'

/** A question of a made-up checklist. */
export const question = (itemId: string, itemDescription: string, verbatimClauseText: string | null, extra: Partial<VersionItem> = {}): VersionItem => ({
  itemId, itemDescription, category: 'Safety', severity: 'major', reference: null, itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText, itemCode: null, rowType: 'ITEM', evidenceSource: null, ...extra,
})

/** A real small PDF, read as the app reads one. Each list is a page; an empty line starts a new paragraph. */
export const documentOf = (...pages: string[][]): Promise<PdfText> => readPdf(buildPdf(pages.map((lines) => textPage(lines.flatMap((l) => [l, ''])))))

export const changesOf = async (before: PdfText, after: PdfText) => (await compareDocuments(before, after)).changes
