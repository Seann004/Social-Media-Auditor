import { diffArrays, type ChangeObject } from 'diff'

/** A stretch of both lists that is the same (`a` and `b` then have the same length) or differs. */
export interface Run {
  equal: boolean
  a: number
  b: number
}

/**
 * How many entries may differ before the exact method is given up. A count and not a time, so that the same two
 * documents give the same answer on every machine.
 */
const MAX_EDITS = 1_500

type Keys = readonly string[]

function append(runs: Run[], run: Run): Run[] {
  if (run.a === 0 && run.b === 0) return runs
  const last = runs.at(-1)
  if (last?.equal !== run.equal) return [...runs, run]
  return [...runs.slice(0, -1), { equal: run.equal, a: last.a + run.a, b: last.b + run.b }]
}

/** The smallest difference, or null when the lists differ too much for it. */
function exact(a: Keys, b: Keys): Run[] | null {
  const parts = diffArrays([...a], [...b], { maxEditLength: MAX_EDITS }) as ChangeObject<string[]>[] | undefined
  if (parts === undefined) return null
  return parts.map((part) => {
    const count = part.value.length
    return { equal: !part.added && !part.removed, a: part.added ? 0 : count, b: part.removed ? 0 : count }
  })
}

/** Where each entry that occurs only once stands. */
function singles(keys: Keys): Map<string, number> {
  const places = new Map<string, number>()
  keys.forEach((key, i) => places.set(key, places.has(key) ? -1 : i))
  return new Map([...places].filter(([, i]) => i >= 0))
}

/** The longest series of pairs that moves forward in both lists. The pairs come in the order of the first. */
function forward(pairs: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  const tails: number[] = []
  const before: number[] = []
  pairs.forEach(([, b], k) => {
    let [low, high] = [0, tails.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (pairs[tails[middle]][1] < b) low = middle + 1
      else high = middle
    }
    before[k] = low > 0 ? tails[low - 1] : -1
    tails[low] = k
  })
  const series: (readonly [number, number])[] = []
  for (let k = tails.at(-1) ?? -1; k >= 0; k = before[k]) series.push(pairs[k])
  return series.reverse()
}

/** Lines the lists up by the entries that occur once in each, and looks closer at what lies between them. */
function byLandmarks(a: Keys, b: Keys): Run[] {
  const inB = singles(b)
  const shared = [...singles(a)].flatMap(([key, i]) => (inB.has(key) ? [[i, inB.get(key)!] as const] : []))
  const landmarks = forward(shared)
  if (landmarks.length === 0) return [{ equal: false, a: a.length, b: b.length }]
  let [i, j] = [0, 0]
  const runs: Run[] = []
  for (const [p, q] of [...landmarks, [a.length, b.length] as const]) {
    runs.push(...runsOf(a.slice(i, p), b.slice(j, q)))
    if (p < a.length) runs.push({ equal: true, a: 1, b: 1 })
    i = p + 1
    j = q + 1
  }
  return runs
}

/** Runs of equal and of different entries, in order, which together cover both lists. */
export function runsOf(a: Keys, b: Keys): Run[] {
  if (a.length === 0 || b.length === 0) return append([], { equal: false, a: a.length, b: b.length })
  return (exact(a, b) ?? byLandmarks(a, b)).reduce(append, [])
}
