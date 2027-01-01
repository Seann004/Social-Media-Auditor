/** Parameters that only say where a link was clicked ("?helpref=…", "utm_…"): two links that differ only in them are one page. */
const TRACKING_PARAM = /^(?:utm_.*|.*ref|ref_.*|entry_point|source|from|fbclid|gclid)$/i

/** An address without tracking parameters or a fragment: two pages with the same one are the same page. */
export function pageAddress(url: string): string {
  const u = new URL(url)
  u.hash = ''
  for (const name of [...u.searchParams.keys()]) if (TRACKING_PARAM.test(name)) u.searchParams.delete(name)
  return u.href
}

/** The same, or empty for what is no web address. */
export const pageAddressOrNone = (url: string): string => (/^https?:/i.test(url) && URL.canParse(url) ? pageAddress(url) : '')
