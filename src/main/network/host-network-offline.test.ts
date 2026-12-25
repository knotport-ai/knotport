import { afterEach, describe, expect, it, vi } from 'vitest'
import { hostNetworkOffline, setHostOnlineReader } from './host-network-offline'

const resolves = async () => ({ address: '127.0.0.1', family: 4 })
const fails = () =>
  Promise.reject(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }))

describe('hostNetworkOffline', () => {
  afterEach(() => setHostOnlineReader(undefined))

  it("reads the installed host's OS connection state when the probe brings none", async () => {
    const lookup = vi.fn(resolves)
    expect(await hostNetworkOffline(['a.test'], { lookup })).toBe(false)
    setHostOnlineReader(() => false)
    expect(await hostNetworkOffline(['a.test'], { lookup })).toBe(true)
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('is offline when the OS reports no connection, without a lookup', async () => {
    const lookup = vi.fn(resolves)
    expect(await hostNetworkOffline(['example.test'], { isOnline: () => false, lookup })).toBe(true)
    expect(lookup).not.toHaveBeenCalled()
  })

  it('is online once any one name resolves', async () => {
    const lookup = vi.fn((name: string) => (name === 'b.test' ? resolves() : fails()))
    expect(await hostNetworkOffline(['a.test', 'b.test'], { isOnline: () => true, lookup })).toBe(
      false
    )
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('is offline when every lookup fails or none answers in time', async () => {
    expect(
      await hostNetworkOffline(['a.test', 'b.test'], { isOnline: () => true, lookup: fails })
    ).toBe(true)
    const never = () => new Promise<never>(() => {})
    expect(
      await hostNetworkOffline(['a.test'], { isOnline: () => true, lookup: never, timeoutMs: 5 })
    ).toBe(true)
  })

  it('reads an OS check that throws as no outage, leaving the lookups to tell', async () => {
    const isOnline = () => {
      throw new Error('net unavailable')
    }
    expect(await hostNetworkOffline(['a.test'], { isOnline, lookup: resolves })).toBe(false)
    expect(await hostNetworkOffline(['a.test'], { isOnline, lookup: fails })).toBe(true)
    expect(await hostNetworkOffline([], { isOnline: () => true, lookup: fails })).toBe(false)
  })
})
