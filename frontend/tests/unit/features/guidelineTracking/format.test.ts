import { describe, expect, it } from 'vitest'
import { changeSummary, checkTone, fileSize, versionTitle } from '../../../../src/features/guidelineTracking/format'

describe('changeSummary', () => {
  it('lists only what changed', () => {
    expect(changeSummary({ added: 2, removed: 0, modified: 1, moved: 0 })).toBe('2 added · 1 reworded')
    expect(changeSummary({ added: 1, removed: 3, modified: 0, moved: 1 })).toBe('1 added · 3 removed · 1 moved')
  })

  it('says so when no wording changed', () => {
    expect(changeSummary({ added: 0, removed: 0, modified: 0, moved: 0 })).toBe('No wording changed')
  })
})

describe('versionTitle', () => {
  it('uses the name an admin gave, with the number', () => {
    expect(versionTitle({ versionNo: 2, label: null })).toBe('Version 2')
    expect(versionTitle({ versionNo: 3, label: '2025 edition' })).toBe('Version 3 · 2025 edition')
  })
})

describe('fileSize', () => {
  it('reads in KB or MB', () => {
    expect(fileSize(800)).toBe('1 KB')
    expect(fileSize(340_000)).toBe('332 KB')
    expect(fileSize(2_500_000)).toBe('2.4 MB')
  })
})

describe('checkTone', () => {
  it('names each result', () => {
    expect(checkTone('new_version').label).toBe('New version')
    expect(checkTone('failed').label).toBe('Could not check')
    expect(checkTone('unchanged').label).toBe('No new version')
    expect(checkTone('first_version').label).toBe('First version')
  })
})
