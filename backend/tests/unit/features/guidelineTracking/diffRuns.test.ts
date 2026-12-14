import { describe, expect, it, vi } from 'vitest'
import { runsOf } from '../../../../src/features/guidelineTracking/diffRuns.js'

const many = (word: string, n: number) => Array.from({ length: n }, (_, i) => `${word}${i}`)

describe('runsOf', () => {
  it('covers both lists with runs that are equal or differ', () => {
    expect(runsOf(['a', 'b', 'c', 'd'], ['a', 'x', 'y', 'c', 'd'])).toEqual([
      { equal: true, a: 1, b: 1 },
      { equal: false, a: 1, b: 2 },
      { equal: true, a: 2, b: 2 },
    ])
    expect(runsOf([], ['a'])).toEqual([{ equal: false, a: 0, b: 1 }])
    expect(runsOf([], [])).toEqual([])
  })

  it('gives the same answer however slow the machine is', () => {
    const [a, b] = [many('s', 50), many('s', 50).toSpliced(20, 1, 'new')]
    const usual = runsOf(a, b)
    let clock = 0
    const slow = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 60_000))
    expect(runsOf(a, b)).toEqual(usual)
    slow.mockRestore()
    expect(usual).toHaveLength(3)
  })

  it('finds what stayed when most of two long lists differs', () => {
    const a = [...many('old', 3000), 'kept 1', 'twice', 'twice', ...many('older', 3000), 'kept 2']
    const b = [...many('new', 4000), 'kept 1', 'twice', 'twice', ...many('newer', 2000), 'kept 2']
    expect(runsOf(a, b)).toEqual([
      { equal: false, a: 3000, b: 4000 },
      { equal: true, a: 1, b: 1 },
      { equal: false, a: 3002, b: 2002 },
      { equal: true, a: 1, b: 1 },
    ])
  })

  it('keeps the longest part that is still in order when a block of a rewritten list moved', () => {
    const a = [...many('old', 2000), 'm1', 'm2', 'k1', 'k2', 'k3']
    const b = ['k1', 'k2', 'k3', ...many('new', 2000), 'm1', 'm2']
    expect(runsOf(a, b).filter((r) => r.equal)).toEqual([{ equal: true, a: 3, b: 3 }])
  })

  it('says everything differs when nothing is shared', () => {
    expect(runsOf(many('a', 4000), many('b', 4000))).toEqual([{ equal: false, a: 4000, b: 4000 }])
  })
})
