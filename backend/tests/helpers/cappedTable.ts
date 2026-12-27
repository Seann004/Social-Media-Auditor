/** A table that answers like PostgREST: never more than its row cap in one reply, whatever the range asks for. */

type Row = Record<string, unknown>

/** PostgREST's default db-max-rows. */
export const POSTGREST_CAP = 1_000

export interface TableReads {
  orders: string[]
  ranges: [number, number][]
}

export const newReads = (): TableReads => ({ orders: [], ranges: [] })

/** `reads` collects what was asked for. `failOnRead`: the read, counted from 1, that the database fails. */
export function cappedTable(rows: Row[], reads: TableReads, failOnRead?: number) {
  const query = (window: [number, number]): any => ({
    select: () => query(window),
    eq: () => query(window),
    in: () => query(window),
    order: (column: string) => {
      reads.orders.push(column)
      return query(window)
    },
    range: (from: number, to: number) => {
      reads.ranges.push([from, to])
      return query([from, to])
    },
    then: (done: (v: unknown) => unknown) => {
      const failing = failOnRead !== undefined && reads.ranges.length === failOnRead
      const answer = failing
        ? { data: null, error: { message: 'down' } }
        : { data: rows.slice(window[0], Math.min(window[1] + 1, window[0] + POSTGREST_CAP)), error: null }
      return Promise.resolve(answer).then(done)
    },
  })
  return query([0, Number.MAX_SAFE_INTEGER])
}
