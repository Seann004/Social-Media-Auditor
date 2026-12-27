import { describe, expect, it } from 'vitest'
import { versionParts } from '../../../../src/features/guidelines/versionParts'

describe('versionParts', () => {
  it('splits the number from the note that says how the checklist was made', () => {
    expect(versionParts('1.0 (Excel Import)')).toEqual({ number: '1.0', note: 'Excel Import' })
    expect(versionParts('1.2 (Claude whole document)')).toEqual({ number: '1.2', note: 'Claude whole document' })
  })
  it('gives no note when there is none', () => {
    expect(versionParts('1')).toEqual({ number: '1', note: null })
    expect(versionParts('1.1 ()')).toEqual({ number: '1.1', note: null })
  })
  it('gives nothing for empty text', () => {
    expect(versionParts('')).toEqual({ number: '', note: null })
    expect(versionParts(null)).toEqual({ number: '', note: null })
  })
})
