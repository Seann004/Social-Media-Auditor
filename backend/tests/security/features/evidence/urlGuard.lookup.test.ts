import { describe, expect, it } from 'vitest'
import { createHostLookup, createUrlGuard, type HostLookupParts } from '../../../../src/features/evidence/urlGuard.js'

/**
 * The guard's own host lookup. On Windows the system lookup of a host with no IPv6 address waits about 11 seconds, longer
 * than an app such as TikTok waits for its own requests. The DNS servers are asked directly instead, for IPv4 and IPv6;
 * the system lookup (hosts file, localhost) is used only when they find nothing or cannot answer. Every address found is
 * still checked: nothing found, or any private address, still blocks.
 */
const never = <T>(): Promise<T> => new Promise<T>(() => undefined)
const fail = (code: string) => async () => Promise.reject(Object.assign(new Error(code), { code }))

function parts(over: Partial<HostLookupParts>): HostLookupParts {
  return {
    dns4: async () => [{ address: '93.184.216.34' }],
    dns6: async () => [],
    system: never,
    ...over,
  }
}

describe('the host lookup', () => {
  it('uses the IPv4 and IPv6 DNS answers together, without waiting for the system lookup', async () => {
    const lookup = createHostLookup(parts({ dns4: async () => [{ address: '1.1.1.1' }], dns6: async () => [{ address: '2606:4700::1111' }] }))
    expect(await lookup('both.example')).toEqual([{ address: '1.1.1.1' }, { address: '2606:4700::1111' }])
  })

  it('treats a host with no IPv6 record as having only its IPv4 addresses', async () => {
    const lookup = createHostLookup(parts({ dns6: fail('ENODATA') }))
    expect(await lookup('v4only.example')).toEqual([{ address: '93.184.216.34' }])
  })

  it('asks the system when DNS knows nothing of the host, as for a hosts-file name', async () => {
    const lookup = createHostLookup(parts({ dns4: fail('ENOTFOUND'), dns6: fail('ENOTFOUND'), system: async () => [{ address: '127.0.0.1' }] }))
    expect(await lookup('localhost')).toEqual([{ address: '127.0.0.1' }])
  })

  it('asks the system when a DNS query cannot be answered', async () => {
    const lookup = createHostLookup(parts({ dns6: fail('ETIMEOUT'), system: async () => [{ address: '8.8.8.8' }] }))
    expect(await lookup('flaky.example')).toEqual([{ address: '8.8.8.8' }])
  })

  it('fails when neither DNS nor the system finds an address', async () => {
    const lookup = createHostLookup(parts({ dns4: fail('ENOTFOUND'), dns6: fail('ENOTFOUND'), system: fail('ENOTFOUND') }))
    await expect(lookup('nowhere.example')).rejects.toThrow()
  })
})

describe('the guard with this lookup', () => {
  it('blocks a host whose IPv6 address is private', async () => {
    const guard = createUrlGuard({ lookup: createHostLookup(parts({ dns6: async () => [{ address: 'fc00::1' }] })) })
    expect((await guard.check('https://sneaky.example/')).allowed).toBe(false)
  })

  it('blocks a host whose IPv4 address is private', async () => {
    const guard = createUrlGuard({ lookup: createHostLookup(parts({ dns4: async () => [{ address: '10.0.0.1' }] })) })
    expect((await guard.check('https://inside.example/')).allowed).toBe(false)
  })

  it('blocks a hosts-file name that points at a private address', async () => {
    const guard = createUrlGuard({ lookup: createHostLookup(parts({ dns4: fail('ENOTFOUND'), dns6: fail('ENOTFOUND'), system: async () => [{ address: '192.168.1.5' }] })) })
    expect((await guard.check('https://router.home/')).allowed).toBe(false)
  })

  it('blocks a host nothing can find', async () => {
    const guard = createUrlGuard({ lookup: createHostLookup(parts({ dns4: fail('ENOTFOUND'), dns6: fail('ENOTFOUND'), system: fail('ENOTFOUND') })) })
    expect((await guard.check('https://nowhere.example/')).allowed).toBe(false)
  })

  it('allows a public host from the DNS answers alone', async () => {
    const guard = createUrlGuard({ lookup: createHostLookup(parts({})) })
    expect(await guard.check('https://public.example/')).toEqual({ allowed: true })
  })
})
