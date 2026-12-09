import { promises as dns } from 'node:dns'
import ipaddr from 'ipaddr.js'

export type LookupFn = (host: string) => Promise<{ address: string }[]>

export type UrlCheckResult = { allowed: true } | { allowed: false; reason: string }

export interface UrlGuard {
  check(url: string): Promise<UrlCheckResult>
}

export interface UrlGuardOptions {
  /** Exact `host:port` entries that may resolve to private addresses. */
  allowedPrivateHosts?: string[]
  lookup?: LookupFn
}

const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443' }

/** The lookups createHostLookup is made of, so tests can stand in for the real ones. */
export interface HostLookupParts {
  /** IPv4 addresses, asked of the DNS servers directly. */
  dns4: LookupFn
  /** IPv6 addresses, asked of the DNS servers directly. */
  dns6: LookupFn
  /** Every address from the system: the hosts file and localhost included, but slow on Windows. */
  system: LookupFn
}

/** A missing record or host, as opposed to a query that could not get an answer. */
const NO_RECORD = new Set(['ENODATA', 'ENOTFOUND'])
const isNoRecord = (err: unknown): boolean => NO_RECORD.has((err as { code?: string } | null)?.code ?? '')

const asAddresses = (list: string[]) => list.map((address) => ({ address }))

const REAL_LOOKUP: HostLookupParts = {
  dns4: async (host) => asAddresses(await dns.resolve4(host)),
  dns6: async (host) => asAddresses(await dns.resolve6(host)),
  system: (host) => dns.lookup(host, { all: true }),
}

/**
 * Every address of a host. On Windows the system lookup of a host with no IPv6 address waits about 11 seconds, longer
 * than an app such as TikTok waits for its own request, so its sign-in never loads. The DNS servers are asked directly
 * instead, for IPv4 and IPv6 at once. The system lookup is used only when they find nothing (a hosts-file name,
 * localhost) or one of them cannot answer. It fails closed: when nothing finds an address it rejects, and the guard blocks.
 */
export function createHostLookup(parts: HostLookupParts = REAL_LOOKUP): LookupFn {
  return async (host) => {
    const [v4, v6] = await Promise.allSettled([parts.dns4(host), parts.dns6(host)])
    const unanswered = [v4, v6].some((r) => r.status === 'rejected' && !isNoRecord(r.reason))
    const addresses = [v4, v6].flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    if (unanswered || addresses.length === 0) return parts.system(host)
    return addresses
  }
}

const defaultLookup: LookupFn = createHostLookup()

const blocked = (reason: string): UrlCheckResult => ({ allowed: false, reason })

const GLOBAL_UNICAST_V6 = ipaddr.IPv6.parseCIDR('2000::/3')

function isPublicAddress(ip: string): boolean {
  try {
    const addr = ipaddr.process(ip)
    if (addr.kind() === 'ipv6') {
      // Only global unicast 2000::/3; rejects ::/96 IPv4-compatible and other odd ranges.
      return (addr as ipaddr.IPv6).match(GLOBAL_UNICAST_V6) && addr.range() === 'unicast'
    }
    return addr.range() === 'unicast'
  } catch {
    return false
  }
}

export function createUrlGuard(opts: UrlGuardOptions = {}): UrlGuard {
  const allowedPrivate = new Set((opts.allowedPrivateHosts ?? []).map((h) => h.toLowerCase()))
  const lookup = opts.lookup ?? defaultLookup
  const cache = new Map<string, Promise<{ address: string }[]>>()

  const resolve = (host: string) => {
    const hit = cache.get(host)
    if (hit) return hit
    const pending = lookup(host)
    cache.set(host, pending)
    // Do not cache failures, so a transient DNS error can be retried.
    pending.catch(() => cache.delete(host))
    return pending
  }

  return {
    async check(rawUrl: string): Promise<UrlCheckResult> {
      let url: URL
      try {
        url = new URL(rawUrl)
      } catch {
        return blocked('Not a valid URL')
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return blocked(`Scheme ${url.protocol} is not allowed`)
      }
      if (url.username || url.password) return blocked('URLs with credentials are not allowed')

      const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
      const port = url.port || DEFAULT_PORTS[url.protocol]
      const hostPort = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
      if (allowedPrivate.has(hostPort) || allowedPrivate.has(`${host}:${port}`)) {
        return { allowed: true }
      }

      if (host === 'localhost' || host.endsWith('.localhost')) {
        return blocked('Host resolves to a non-public address')
      }

      if (ipaddr.isValid(host)) {
        return isPublicAddress(host) ? { allowed: true } : blocked('Host is a non-public address')
      }

      let addresses: { address: string }[]
      try {
        addresses = await resolve(host)
      } catch {
        return blocked('Host could not be resolved')
      }
      if (addresses.length === 0) return blocked('Host could not be resolved')
      if (!addresses.every((a) => isPublicAddress(a.address))) {
        return blocked('Host resolves to a non-public address')
      }
      return { allowed: true }
    },
  }
}
