import { describe, expect, it } from 'vitest'
import { changeSummary, checkTone, fileSize, shortParts, versionTitle } from '../../../../src/features/guidelineTracking/format'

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
    expect(checkTone('unchanged').label).toBe('No change')
    expect(checkTone('first_version').label).toBe('First version')
  })
})

describe('shortParts', () => {
  const long = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')

  it('shortens long unchanged text and keeps the words beside a change', () => {
    const parts = shortParts([{ op: 'same', text: long }, { op: 'added', text: 'not' }, { op: 'same', text: long }])
    expect(parts[0].text.startsWith('… ')).toBe(true)
    expect(parts[0].text.endsWith('w39')).toBe(true)
    expect(parts[1]).toEqual({ op: 'added', text: 'not' })
    expect(parts[2].text.startsWith('w0 ')).toBe(true)
    expect(parts[2].text.endsWith(' …')).toBe(true)
  })

  it('cuts the middle out of unchanged text between two changes', () => {
    const [, middle] = shortParts([{ op: 'removed', text: 'a' }, { op: 'same', text: long }, { op: 'added', text: 'b' }])
    expect(middle.text).toMatch(/^w0 .* … .* w39$/)
  })

  it('never shortens what changed, or text that is short already', () => {
    const parts = [{ op: 'added' as const, text: long }, { op: 'same' as const, text: 'a b c' }]
    expect(shortParts(parts)).toEqual(parts)
  })
})
