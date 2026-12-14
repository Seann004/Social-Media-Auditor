export { MAX_REDIRECT_HOPS, USER_AGENT } from '../evidence/config.js'

/** Longest wait for a web page. Longer than for an app check: nobody is in a hurry, and regulators' websites can be slow. */
export const PAGE_TIMEOUT_MS = 45_000
/** Longest time one document may take to download, however slowly it keeps coming. */
export const DOWNLOAD_LIMIT_MS = 5 * 60_000
/** Largest document, downloaded or uploaded. */
export const MAX_DOCUMENT_BYTES = 30 * 1024 * 1024
export const DOCUMENT_BUCKET = 'guideline-documents'
