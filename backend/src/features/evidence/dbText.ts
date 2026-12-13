/**
 * Text the database can read. Page text cut at a length limit can end in half an emoji (a lone
 * surrogate); the database then rejects the whole save as "Empty or invalid json" and the run
 * stops. Postgres text also cannot hold NUL. Returns a cleaned copy; the input is not changed.
 */
export function dbSafe<T>(value: T): T {
  return clean(value) as T
}

/** Half of an emoji: a first half with no second half after it, or a second half with no first. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

function clean(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(LONE_SURROGATE, '\uFFFD').replaceAll('\u0000', '')
  if (Array.isArray(value)) return value.map(clean)
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]))
  }
  return value
}
