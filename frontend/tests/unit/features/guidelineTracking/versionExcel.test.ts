import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../src/features/guidelineTracking/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../src/features/guidelineTracking/api')>()),
  fetchChecklistVersionItems: vi.fn(),
}))
vi.mock('../../../../src/features/guidelines/exportExcel', () => ({ exportGuidelineToExcel: vi.fn().mockResolvedValue(undefined) }))

import * as trackingApi from '../../../../src/features/guidelineTracking/api'
import { TrackingApiError } from '../../../../src/features/guidelineTracking/api'
import type { VersionQuestion } from '../../../../src/features/guidelineTracking/types'
import { exportChecklistVersion } from '../../../../src/features/guidelineTracking/versionExcel'
import { exportGuidelineToExcel } from '../../../../src/features/guidelines/exportExcel'

const api = vi.mocked(trackingApi)
const guideline = { id: 'G1', name: 'Children Code', shortName: 'CC', version: '1.2 (Excel Import)', description: '', source: '', categories: [], itemCount: 2, lastUpdated: '' }
const question: VersionQuestion = {
  itemId: 'a', itemDescription: 'Is age checked?', category: 'Age', severity: 'major', reference: '2.1', itemName: null, helpText: null, answerOptions: null,
  verbatimClauseText: null, itemCode: null, rowType: null, evidenceSource: 'documents',
}

beforeEach(() => vi.clearAllMocks())

describe('exportChecklistVersion', () => {
  it("builds the Excel from that version's questions, with its number in the file name", async () => {
    api.fetchChecklistVersionItems.mockResolvedValue({ number: '1.0', items: [question] })
    await exportChecklistVersion(guideline as never, 'v10')
    const [shown, items] = vi.mocked(exportGuidelineToExcel).mock.calls[0]
    expect(shown).toMatchObject({ id: 'G1', version: '1.0' })
    expect(items).toEqual([expect.objectContaining({ id: 'a', guidelineId: 'G1', text: 'Is age checked?', category: 'Age', severity: 'major', reference: '2.1', evidenceSource: 'documents' })])
    expect(api.fetchChecklistVersionItems).toHaveBeenCalledWith('G1', 'v10')
  })

  it('fails when the version cannot be read, building nothing', async () => {
    api.fetchChecklistVersionItems.mockRejectedValue(new TrackingApiError(0, 'Could not reach the server.'))
    await expect(exportChecklistVersion(guideline as never, 'v10')).rejects.toThrow('Could not reach the server.')
    expect(exportGuidelineToExcel).not.toHaveBeenCalled()
  })
})
